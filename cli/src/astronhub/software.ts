import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { lock } from 'proper-lockfile'
import { gt, satisfies, valid } from 'semver'
import type { components } from '../../../web/src/api/generated/schema'
import { savePackage, unpackSoftware } from './software-archive'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { Catalog, type Resource } from './catalog'
import { applyNative, installDmg, installerFor, isNative, preflightNative } from './installer'
import { identifyNative, removeNative, type NativeOptions } from './native-package'
import {
  activate, fingerprint, hasDirectory, inspectFiles, installerFile, locations,
  readInstallation, reconcileSoftware, saveReceipt, type Receipt
} from './software-store'

type Schema = components['schemas']
export type SoftwareOptions = NativeOptions & {
  dryRun?: boolean; check?: boolean; force?: boolean; packageId?: number; expectedIntegrity?: string; versionRange?: string
}
type Operation = 'install' | 'update' | 'uninstall' | 'repair'

function invalid(message: string): never {
  throw new CliError(message, EXIT.validation)
}

export function selectPackage(detail: Schema['SoftwareAppDetailResponse'], resource: Resource, requested?: number, range?: string) {
  if (detail.slug !== resource.slug || detail.status?.toUpperCase() !== 'PUBLISHED') invalid('Software is not published')
  const os = process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : process.platform.toUpperCase()
  const arch = process.arch === 'x64' ? 'X86_64' : process.arch === 'ia32' ? 'X86' : process.arch.toUpperCase()
  const candidates = (detail.releases ?? []).flatMap(release => {
    const version = release.displayVersion
    if (!version || (resource.version && version !== resource.version) || (range && !satisfies(version, range))) return []
    return (release.packages ?? []).filter(pkg =>
      pkg.status?.toUpperCase() === 'PUBLISHED' && pkg.targetOs?.toUpperCase() === os &&
      [arch, 'NOARCH'].includes(pkg.targetArch?.toUpperCase() ?? '') &&
      (requested === undefined || pkg.id === requested)
    ).map(pkg => ({
      version, pkg, recommended: release.recommendations?.some(r => r.packageRevisionId === pkg.id) ?? false
    }))
  })
  if (!candidates.length) invalid(`No compatible published package for ${os}/${arch}`)
  const versions = [...new Set(candidates.map(c => c.version))]
  if (versions.length > 1 && !versions.every(v => valid(v))) invalid('Specify an exact @version for non-semver releases')
  const version = versions.reduce((a, b) => gt(b, a) ? b : a)
  let choices = candidates.filter(c => c.version === version)
  if (choices.some(c => c.recommended)) choices = choices.filter(c => c.recommended)
  if (choices.some(c => c.pkg.targetArch?.toUpperCase() === arch)) choices = choices.filter(c => c.pkg.targetArch?.toUpperCase() === arch)
  if (choices.length !== 1) throw new CliError('Select a package with --package-id', EXIT.usage, { packages: choices.map(c => c.pkg.id) })
  const { id, sha256, byteSize, format, targetDistro } = choices[0]!.pkg
  if (targetDistro && !requested) invalid('Confirm distribution compatibility with --package-id')
  if (!id || !Number.isSafeInteger(id) || id < 1 || !sha256 || !/^[a-f0-9]{64}$/i.test(sha256) ||
    !byteSize || !Number.isSafeInteger(byteSize) || byteSize < 1 || !format) invalid('Invalid package metadata')
  return { packageId: id, version, fullVersion: choices[0]!.pkg.originalFullVersion || version,
    sha256: sha256.toLowerCase(), byteSize, format: format.toUpperCase() }
}

export async function download(catalog: Catalog, pkg: ReturnType<typeof selectPackage>, file: string) {
  const { sessionId } = await catalog.data<Schema['SoftwareDownloadSessionResponse']>(
    `software/packages/${pkg.packageId}/download-sessions`, 'POST')
  if (!sessionId || !/^[a-zA-Z0-9_-]+$/.test(sessionId)) invalid('Invalid download session')
  const response = await catalog.request(`software/downloads/${sessionId}`, 'GET', true)
  await savePackage(response, file, pkg)
}

export async function manageSoftware(catalog: Catalog, resource: Resource, operation: Operation, options: SoftwareOptions) {
  const paths = locations(catalog.site, resource)
  const { base, directory, backup, pending } = paths
  const preview = Boolean(options.dryRun || options.check)
  const { coordinate } = resource
  if (resource.kind !== 'software') throw new CliError('Expected software:slug', EXIT.usage)
  const local = operation === 'uninstall' || operation === 'repair'
  if (local && (resource.version || options.packageId !== undefined || options.installer || options.productKey)) {
    throw new CliError('Use an unversioned software coordinate', EXIT.usage)
  }
  if (!preview) await mkdir(base, { recursive: true })
  const unlock = preview ? undefined : await lock(base, { realpath: false, lockfilePath: join(base, '.lock') })
  try {
    const interrupted = await hasDirectory(pending) || await hasDirectory(backup)
    if (operation === 'repair') {
      const recovery = preview ? (interrupted ? 'pending' : (await readInstallation(catalog.site, resource))?.status ?? 'absent')
        : await reconcileSoftware(catalog.site, resource, async receipt => {
          if (!options.yes) throw new CliError('Restoring a missing native installation requires --yes', EXIT.usage)
          const pkg = selectPackage(await catalog.software(resource.slug), resource, receipt.packageId)
          if (pkg.sha256 !== receipt.sha256 || pkg.format !== receipt.native?.format) invalid('Original package no longer matches')
          if (await inspectFiles(directory, receipt) !== 'ok') invalid('Original installer changed')
        })
      return { ok: true, coordinate, recovery, dryRun: preview }
    }
    if (interrupted) throw new CliError('An interrupted operation needs recovery', EXIT.filesystem,
      { next: `astronhub repair ${coordinate}` })
    const installed = await readInstallation(catalog.site, resource)
    if (operation !== 'install' && !installed) invalid('Software is not installed from this registry')
    if (installed && installed.status !== 'ok' && (!options.force || installed.native) &&
        !(operation === 'uninstall' && installed.native && installed.status === 'missing')) {
      invalid(installed.native ? 'Native installation changed. Verify its identity and local files first.'
        : 'Local installation changed. Back up changes and use --force')
    }
    const common = { ok: true, coordinate, operation, dryRun: preview, currentVersion: installed?.version ?? null }
    if (operation === 'uninstall' && installed) {
      const plan = { ...common, installer: installed.installer ?? 'archive', native: installed.native, requiresConfirmation: Boolean(installed.native) }
      if (preview) return { ...plan, changed: false }
      if (installed.native && !options.yes) throw new CliError('Native removal requires --yes', EXIT.usage, plan)
      const rebootRequired = installed.native ? await removeNative(installed.native, installed.uninstallHash) : false
      await rm(directory, { recursive: true })
      return { ...plan, changed: true, rebootRequired }
    }
    const pkg = selectPackage(await catalog.software(resource.slug), resource,
      options.packageId === undefined ? undefined : Number(options.packageId), options.versionRange)
    if (options.expectedIntegrity && options.expectedIntegrity !== pkg.sha256) invalid('Software differs from lock')
    const selected = installed?.installer === 'portable' && !options.installer && pkg.format === 'EXE'
      ? { ...options, installer: 'portable' } : options
    const mode = installerFor(pkg.format, selected, installed?.native)
    const native = isNative(mode)
    if (installed && native !== Boolean(installed.native)) invalid('Uninstall before switching between portable and system packages')
    const plan = { ...common, ...pkg, installer: mode, requiresConfirmation: native,
      path: native ? null : join(directory, 'app') }
    if (installed?.status === 'ok' && installed.packageId === pkg.packageId && installed.sha256 === pkg.sha256) {
      return { ...plan, changed: false, updateAvailable: false }
    }
    if (installed && operation === 'update' && !resource.version && !options.packageId &&
        !(valid(pkg.version) && valid(installed.version) && gt(pkg.version, installed.version))) {
      invalid('Use an explicit version or package ID to replace this release')
    }
    if (preview) return { ...plan, changed: false, updateAvailable: Boolean(installed) }
    if (native && !options.yes) throw new CliError('Native installation requires --yes', EXIT.usage, plan)
    const temp = join(base, `.stage-${randomUUID()}`)
    const app = join(temp, 'app')
    const file = join(temp, 'package.' + pkg.format.toLowerCase())
    await mkdir(temp, { mode: 0o700 })
    try {
      await download(catalog, pkg, file)
      let product
      if (native) {
        const previous = installed?.native
        const productKey = options.productKey ?? (previous?.format === 'EXE' ? previous.id : undefined)
        product = await identifyNative(file, pkg.format, pkg.fullVersion, { installer: mode, ...(productKey ? { productKey } : {}) })
        await preflightNative(product, previous ? { native: previous, uninstallHash: installed?.uninstallHash } : undefined)
        await mkdir(app)
        await rename(file, installerFile(temp, product))
      } else if (mode === 'portable') {
        await mkdir(app)
        await rename(file, join(app, resource.slug + '.exe'))
      } else {
        if (mode === 'dmg') await installDmg(file, app)
        else await unpackSoftware(file, app, pkg.format)
        await rm(file)
      }
      const receipt: Receipt = {
        coordinate, site: catalog.site, version: pkg.version, packageId: pkg.packageId, sha256: pkg.sha256,
        fingerprint: await fingerprint(app, mode === 'dmg'), installedAt: new Date().toISOString(), installer: mode, native: product
      }
      await saveReceipt(temp, receipt)
      if (installed && (!options.force || installed.native) && await inspectFiles(directory, installed) !== 'ok') {
        invalid('Installation changed during download')
      }
      let rebootRequired = false
      if (product) {
        await rename(temp, pending)
        try {
          const result = await applyNative(product, installerFile(pending, product), installed?.native)
          rebootRequired = result.rebootRequired
          receipt.uninstallHash = result.uninstallHash
          await saveReceipt(pending, receipt)
        } catch (error) {
          throw new CliError(error instanceof Error ? error.message : 'Native installation failed', EXIT.generic,
            { ...(error instanceof CliError ? error.details : {}), next: `astronhub repair ${coordinate}` })
        }
      }
      await activate(paths, product ? pending : temp, Boolean(installed))
      return { ...plan, changed: true, rebootRequired, native: product }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  } finally { await unlock?.() }
}
