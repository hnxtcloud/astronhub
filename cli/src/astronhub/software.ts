import { randomUUID } from 'node:crypto'
import { constants, copyFile, link, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { lock } from 'proper-lockfile'
import { gt, satisfies, valid } from 'semver'
import type { components } from '../../../web/src/api/generated/schema'
import { savePackage, unpackSoftware } from './software-archive'
import { exposeTool, toolCommand, unlinkTool } from './tool-bin'
import { locateBin } from './toolchain-store'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { Catalog, type Resource } from './catalog'
import { applyNative, installDmg, installerFor, isNative, preflightNative } from './installer'
import { identifyNative, removeNative, type NativeOptions } from './native-package'
import { detectNvm, useNvm } from './nvm'
import {
  activate, fingerprint, hasDirectory, inspectFiles, installerFile, locations,
  readInstallation, readReceipt, reconcileSoftware, saveReceipt, type Receipt
} from './software-store'

type Schema = components['schemas']
export type SoftwareOptions = NativeOptions & {
  asTool?: boolean
  context?: 'project' | 'export'
  interactive?: boolean
  dryRun?: boolean; check?: boolean; force?: boolean; packageId?: number; expectedIntegrity?: string; versionRange?: string
}
type Operation = 'install' | 'update' | 'uninstall' | 'repair'

function invalid(message: string): never {
  throw new CliError(message, EXIT.validation)
}

export function selectPackage(detail: Schema['SoftwareAppDetailResponse'], resource: Resource, requested?: number, range?: string, archiveOnly = false) {
  if (detail.slug !== resource.slug || detail.status?.toUpperCase() !== 'PUBLISHED') invalid('Software is not published')
  const os = process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : process.platform.toUpperCase()
  const arch = process.arch === 'x64' ? 'X86_64' : process.arch === 'ia32' ? 'X86' : process.arch.toUpperCase()
  const candidates = (detail.releases ?? []).flatMap(release => {
    const version = release.displayVersion
    if (!version || (resource.version && version !== resource.version) || (range && !satisfies(version, range))) return []
    return (release.packages ?? []).filter(pkg =>
      pkg.status?.toUpperCase() === 'PUBLISHED' && pkg.targetOs?.toUpperCase() === os &&
      [arch, 'NOARCH'].includes(pkg.targetArch?.toUpperCase() ?? '') &&
      (!archiveOnly || ['ZIP', 'TAR_GZ', 'TAR_XZ'].includes(pkg.format?.toUpperCase() ?? '')) &&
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

async function nodeManager(detail: Schema['SoftwareAppDetailResponse'], packageId: number) {
  const file = detail.releases?.flatMap(r => r.packages ?? []).find(p => p.id === packageId)?.fileName
  if (/^node(?:[._-]?js)?(?:[-_]?(?:lts|v?\d+))?$/i.test(detail.slug ?? '') ||
      /^node\.js(?:$|\s+(?:v?\d|lts\b))/i.test(detail.name ?? '') ||
      /^node-v\d+\.\d+\.\d+-(?:x64|x86|arm64)\.msi$/i.test(file ?? '')) {
    return detectNvm()
  }
}

export async function download(catalog: Catalog, pkg: ReturnType<typeof selectPackage>, file: string) {
  const { sessionId } = await catalog.data<Schema['SoftwareDownloadSessionResponse']>(
    `software/packages/${pkg.packageId}/download-sessions`, 'POST')
  if (!sessionId || !/^[a-zA-Z0-9_-]+$/.test(sessionId)) invalid('Invalid download session')
  const response = await catalog.request(`software/downloads/${sessionId}`, 'GET', true)
  await savePackage(response, file, pkg)
}

async function publishDownload(file: string, path: string) {
  // Link only verified bytes. On volumes without hard links, still require a new file.
  try {
    await link(file, path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOTSUP' && code !== 'EPERM' && code !== 'ENOSYS' && code !== 'EXDEV') throw error
    await copyFile(file, path, constants.COPYFILE_EXCL)
  }
}

export async function downloadSoftware(catalog: Catalog, resource: Resource, options: Pick<SoftwareOptions, 'packageId' | 'dryRun'>) {
  const pkg = selectPackage(await catalog.software(resource.slug), resource,
    options.packageId === undefined ? undefined : Number(options.packageId))
  if (!['MSI', 'EXE', 'ZIP', 'DMG', 'DEB', 'RPM', 'TAR_GZ', 'TAR_XZ'].includes(pkg.format)) {
    invalid('Unsupported software download format')
  }
  const extension = pkg.format.toLowerCase().replace('_', '.')
  const version = pkg.version.replace(/[^a-zA-Z0-9._+-]/g, '_').slice(0, 64)
  const path = resolve(`xthub-${resource.slug}-${version}-${pkg.packageId}.${extension}`)
  const plan = { ok: true, coordinate: resource.coordinate, operation: 'download', ...pkg, path, dryRun: Boolean(options.dryRun) }
  if (options.dryRun) return { ...plan, changed: false }
  const exists = new CliError('Download destination already exists', EXIT.filesystem, { path })
  if (await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })) throw exists
  const temp = await mkdtemp(resolve('.xthub-download-'))
  const file = join(temp, 'package')
  try {
    await download(catalog, pkg, file)
    await publishDownload(file, path)
    return { ...plan, changed: true }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw exists
    throw error
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function manageSoftware(catalog: Catalog, resource: Resource, operation: Operation, options: SoftwareOptions) {
  const paths = locations(catalog.site, resource)
  const { base, directory, backup, pending } = paths
  const preview = Boolean(options.dryRun || options.check)
  const coordinate = options.asTool ? 'tool:' + resource.slug : resource.coordinate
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
      if (options.asTool) {
        const receipt = await readReceipt(directory, catalog.site, resource) ?? await readReceipt(backup, catalog.site, resource)
        if (!receipt?.tool) invalid('This application is not installed as a CLI tool')
      }
      const recovery = preview ? (interrupted ? 'pending' : (await readInstallation(catalog.site, resource))?.status ?? 'absent')
        : await reconcileSoftware(catalog.site, resource, async receipt => {
          if (!options.yes) throw new CliError('Restoring a missing native installation requires --yes', EXIT.usage)
          const detail = await catalog.software(resource.slug)
          const pkg = selectPackage(detail, resource, receipt.packageId)
          if (pkg.sha256 !== receipt.sha256 || pkg.format !== receipt.native?.format) invalid('Original package no longer matches')
          if (await nodeManager(detail, pkg.packageId)) invalid('Refusing to restore a native Node.js installer alongside nvm')
          if (await inspectFiles(directory, receipt) !== 'ok') invalid('Original installer changed')
        })
      const current = !preview && await readReceipt(directory, catalog.site, resource)
      const link = current && current.tool
        ? await exposeTool(directory, current.tool, directory, current.tool) : {}
      return { ok: true, coordinate, recovery, dryRun: preview, ...link }
    }
    if (interrupted) throw new CliError('An interrupted operation needs recovery', EXIT.filesystem,
      { next: `astronhub repair ${coordinate}` })
    const installed = await readInstallation(catalog.site, resource)
    if (options.asTool && operation !== 'install' && !installed?.tool) invalid('This application is not installed as a CLI tool')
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
      if (installed.tool) await unlinkTool(directory, installed.tool)
      await rm(directory, { recursive: true })
      return { ...plan, changed: true, rebootRequired }
    }
    const detail = await catalog.software(resource.slug)
    const command = options.asTool || installed?.tool ? toolCommand(detail.cliCommand) : undefined
    if (installed?.tool && installed.tool.command !== command) invalid('CLI command changed. Uninstall the previous tool first')
    const pkg = selectPackage(detail, resource,
      options.packageId === undefined ? undefined : Number(options.packageId), options.versionRange, Boolean(command))
    if (options.expectedIntegrity && options.expectedIntegrity !== pkg.sha256) invalid('Software differs from lock')
    const selected = installed?.installer === 'portable' && !options.installer && pkg.format === 'EXE'
      ? { ...options, installer: 'portable' } : options
    const mode = installerFor(pkg.format, selected, installed?.native)
    if (options.interactive && !['msi', 'nsis', 'inno'].includes(mode)) {
      throw new CliError('--interactive requires a Windows MSI, NSIS or Inno Setup installer', EXIT.usage)
    }
    const native = isNative(mode)
    if (installed && native !== Boolean(installed.native)) invalid('Uninstall before switching between portable and system packages')
    const plan = { ...common, ...pkg, installer: mode, requiresConfirmation: native, command,
      ...(options.interactive ? { interactive: true } : {}),
      path: native ? null : join(directory, 'app') }
    if (installed?.status === 'ok' && installed.packageId === pkg.packageId && installed.sha256 === pkg.sha256 &&
        (!command || installed.tool)) {
      const link = !preview && installed.tool ? await exposeTool(directory, installed.tool, directory, installed.tool) : {}
      return { ...plan, changed: false, updateAvailable: false, ...link }
    }
    if (installed && operation === 'update' && !resource.version && !options.packageId &&
        !(valid(pkg.version) && valid(installed.version) && gt(pkg.version, installed.version))) {
      invalid('Use an explicit version or package ID to replace this release')
    }
    // Never run a system Node installer over nvm. A switch is not a package installation:
    // it cannot replace a managed receipt or satisfy a project/offline integrity pin.
    const nvm = native && options.context !== 'export' && await nodeManager(detail, pkg.packageId)
    if (nvm) {
      if (installed) invalid('Both nvm and a managed Node.js installation exist. Resolve the conflict before updating')
      if (options.context === 'project' || options.expectedIntegrity || catalog.forResource) {
        invalid('Cannot install a pinned native Node.js package alongside nvm. Use a portable runtime:node instead')
      }
      if (options.interactive && !preview) {
        throw new CliError('nvm detected; the Node.js installer wizard will not run', EXIT.usage, { next: 'xthub nvm list' })
      }
      const version = /^v?\d+$/.test(pkg.version) && satisfies(pkg.fullVersion, pkg.version) ? pkg.fullVersion : pkg.version
      return { coordinate, ...await useNvm(nvm, version, { ...options, dryRun: preview }, 'catalog') }
    }
    if (preview) return { ...plan, changed: false, updateAvailable: Boolean(installed) }
    if (native && !options.yes && !options.interactive) {
      throw new CliError('Native installation requires --yes or a supported Windows installer with --interactive', EXIT.usage, plan)
    }
    const temp = join(base, `.stage-${randomUUID()}`)
    const app = join(temp, 'app')
    const file = join(temp, 'package.' + pkg.format.toLowerCase())
    await mkdir(temp, { mode: 0o700 })
    try {
      if (command && !catalog.credentialForSite(catalog.site) && !catalog.forResource) {
        await savePackage(await catalog.request(`software/packages/${pkg.packageId}/download`, 'GET', true), file, pkg)
      } else await download(catalog, pkg, file)
      let product
      const previous = installed?.native
      const previousRecord = previous ? { native: previous, uninstallHash: installed?.uninstallHash } : undefined
      if (native) {
        const productKey = options.productKey ?? (previous?.format === 'EXE' ? previous.id : undefined)
        product = await identifyNative(file, pkg.format, pkg.fullVersion, { installer: mode, ...(productKey ? { productKey } : {}) })
        await preflightNative(product, previousRecord)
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
        coordinate: resource.coordinate, site: catalog.site, version: pkg.version, packageId: pkg.packageId, sha256: pkg.sha256,
        tool: command ? { command, bin: await locateBin(app, 'tool', command) } : undefined,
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
          const result = await applyNative(product, installerFile(pending, product), previous, undefined, options.interactive)
          rebootRequired = result.rebootRequired
          receipt.uninstallHash = result.uninstallHash
          await saveReceipt(pending, receipt)
        } catch (error) {
          if (error instanceof CliError && error.details.cancelled) {
            // Discard the pending receipt only if the original system state is intact.
            const unchanged = await preflightNative(product, previousRecord).then(() => true, () => false)
            if (unchanged) {
              await rename(pending, temp)
              throw error
            }
          }
          throw new CliError(error instanceof Error ? error.message : 'Native installation failed', EXIT.generic,
            { ...(error instanceof CliError ? error.details : {}), next: `xthub repair ${coordinate}` })
        }
      }
      const tool = receipt.tool
      const exposure: Partial<Awaited<ReturnType<typeof exposeTool>>> = {}
      await activate(paths, product ? pending : temp, Boolean(installed), tool ? async () => {
        Object.assign(exposure, await exposeTool(directory, tool, backup, installed?.tool))
      } : undefined)
      return { ...plan, ...exposure, changed: true, rebootRequired, native: product }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  } finally { await unlock?.() }
}
