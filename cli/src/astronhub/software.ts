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
import { bindResourcePlan, resourceRevision, stalePlan } from './resource-plan'
import { softwareMetadata } from './software-metadata'
import {
  activate, fingerprint, hasDirectory, inspectFiles, installerFile, locations,
  readInstallation, readReceipt, reconcileSoftware, saveReceipt, type Receipt
} from './software-store'

type Schema = components['schemas']
export type SoftwareOptions = NativeOptions & {
  asTool?: boolean
  context?: 'project' | 'export'
  interactive?: boolean
  elevate?: boolean
  nonInteractive?: boolean
  expectPlanSha256?: string
  dryRun?: boolean; check?: boolean; force?: boolean; packageId?: number; expectedIntegrity?: string; versionRange?: string
}
type Operation = 'install' | 'update' | 'uninstall' | 'repair'

function invalid(message: string): never {
  throw new CliError(message, EXIT.validation)
}

function unsupported(message: string): never {
  throw new CliError(message, EXIT.validation, { code: 'UNSUPPORTED', retryable: false, changed: false, files: [] })
}

function softwareBinding(site: string, coordinate: string, directory: string, native: boolean, current: unknown,
  intent: object, options: SoftwareOptions) {
  const host = process.platform
  const scope = native ? 'machine' : 'user'
  const path = join(directory, 'app')
  return { host, scope, path, ...bindResourcePlan({ site, coordinate, path, host, scope }, current,
    { ...intent, force: Boolean(options.force) }, options.expectPlanSha256) }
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
  const pkg = choices[0]!.pkg
  return { packageId: id, version, fullVersion: pkg.originalFullVersion || version,
    sha256: sha256.toLowerCase(), byteSize, format: format.toUpperCase(),
    targetOs: pkg.targetOs, targetArch: pkg.targetArch, targetDistro, ...softwareMetadata(pkg) }
}

export function isNodePackage(detail: Schema['SoftwareAppDetailResponse'], packageId: number) {
  const file = detail.releases?.flatMap(r => r.packages ?? []).find(p => p.id === packageId)?.fileName
  return /^node(?:[._-]?js)?(?:[-_]?(?:lts|v?\d+))?$/i.test(detail.slug ?? '') ||
      /^node\.js(?:$|\s+(?:v?\d|lts\b))/i.test(detail.name ?? '') ||
      /^node-v\d+\.\d+\.\d+-(?:x64|x86|arm64)\.msi$/i.test(file ?? '')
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

export async function downloadSoftware(catalog: Catalog, resource: Resource, options: Pick<SoftwareOptions, 'packageId' | 'dryRun' | 'expectPlanSha256'>) {
  const pkg = selectPackage(await catalog.software(resource.slug), resource,
    options.packageId === undefined ? undefined : Number(options.packageId))
  if (!['MSI', 'EXE', 'ZIP', 'DMG', 'DEB', 'RPM', 'TAR_GZ', 'TAR_XZ'].includes(pkg.format)) {
    invalid('Unsupported software download format')
  }
  const extension = pkg.format.toLowerCase().replace('_', '.')
  const version = pkg.version.replace(/[^a-zA-Z0-9._+-]/g, '_').slice(0, 64)
  const path = resolve(`xthub-${resource.slug}-${version}-${pkg.packageId}.${extension}`)
  if (await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })) {
    if (options.expectPlanSha256 !== undefined) stalePlan()
    throw new CliError('Download destination already exists', EXIT.filesystem, { path })
  }
  const identity = { site: catalog.site, coordinate: resource.coordinate, host: process.platform, scope: 'download', path }
  const plan = { ok: true, ...identity, operation: 'download', ...pkg, dryRun: Boolean(options.dryRun),
    ...bindResourcePlan(identity, null, { operation: 'download', pkg }, options.expectPlanSha256) }
  if (options.dryRun) return { ...plan, changed: false }
  const temp = await mkdtemp(resolve('.xthub-download-'))
  const file = join(temp, 'package')
  try {
    await download(catalog, pkg, file)
    await publishDownload(file, path)
    return { ...plan, changed: true, revision: resourceRevision({ sha256: pkg.sha256, path }) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      if (options.expectPlanSha256 !== undefined) stalePlan()
      throw new CliError('Download destination already exists', EXIT.filesystem, { path })
    }
    throw error
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

async function repairSoftware(catalog: Catalog, resource: Resource, coordinate: string, options: SoftwareOptions) {
  const { site } = catalog
  const { directory, pending, backup } = locations(site, resource)
  const preview = Boolean(options.dryRun || options.check)
  const current = await readInstallation(site, resource)
  const previous = await readReceipt(backup, site, resource)
  const stage = await readReceipt(pending, site, resource)
  const original = current ?? previous ?? stage
  if (!original) invalid('Software is not installed from this registry')
  if (options.asTool && !original.tool) invalid('This application is not installed as a CLI tool')
  if (!original.native && !original.tool && !previous && !stage) {
    unsupported('Archive or portable installation repair is unsupported')
  }
  if ((previous && await inspectFiles(backup, previous) !== 'ok') ||
      (stage && (!stage.native || await inspectFiles(pending, stage) !== 'ok')) ||
      (current && await inspectFiles(directory, current).catch(() => 'damaged') !== 'ok')) {
    invalid('Managed files changed. Inspect the installation before repair')
  }
  if (!stage && current && !['ok', 'missing'].includes(current.status)) invalid('Installed identity cannot be verified')
  // A native restore runs the retained installer, never a replacement with
  // the same name. Recheck the catalog and cached bytes before invoking it.
  const checkOriginal = async (receipt: Receipt) => {
    const detail = await catalog.software(resource.slug)
    const pkg = selectPackage(detail, { ...resource, version: receipt.version }, receipt.packageId)
    if (pkg.sha256 !== receipt.sha256 || pkg.format !== receipt.native?.format ||
        pkg.installer !== receipt.installer || !pkg.supportedModes.includes('unattended') ||
        (receipt.native.format === 'EXE' && (pkg.productKey !== receipt.native.id || pkg.fullVersion !== receipt.native.version))) {
      invalid('Original package no longer matches')
    }
    if (isNodePackage(detail, pkg.packageId) && await detectNvm()) invalid('Refusing to restore a native Node.js installer alongside nvm')
    const product = await identifyNative(installerFile(directory, receipt.native), pkg.format, pkg.fullVersion,
      { installer: pkg.installer, ...(pkg.productKey ? { productKey: pkg.productKey } : {}) })
    if (resourceRevision(product) !== resourceRevision(receipt.native)) invalid('Original installer identity changed')
  }
  const restore = current?.status === 'missing' && Boolean(current.native)
  if (restore && !stage) await checkOriginal(current)
  const repairScope = previous || stage ? 'interrupted-install' : restore ? 'native-reinstall'
    : original.tool ? 'tool-link' : 'verify'
  const requiresConfirmation = restore || Boolean(!current && previous?.native)
  const intent = { operation: 'repair', repairScope, requiresConfirmation, packageId: original.packageId,
    installer: original.installer ?? 'archive', version: original.version, sha256: original.sha256,
    productKey: original.native?.format === 'EXE' ? original.native.id : null }
  const state = previous || stage ? { current, previous, stage } : current
  const plan = { ok: true, coordinate, ...intent, dryRun: preview, recovery: previous || stage ? 'pending' : current?.status,
    ...softwareBinding(site, coordinate, directory, Boolean(original.native), state, intent, options) }
  if (preview) return { ...plan, changed: false, rebootRequired: false }
  if (requiresConfirmation && !options.yes) throw new CliError('Restoring a missing native installation requires --yes', EXIT.usage)
  const recovery = await reconcileSoftware(site, resource, async receipt => {
    if (!requiresConfirmation || !options.yes) stalePlan()
    await checkOriginal(receipt)
    if (await inspectFiles(directory, receipt) !== 'ok') invalid('Original installer changed')
  })
  const after = await readInstallation(site, resource)
  const link = after?.tool ? await exposeTool(directory, after.tool, directory, after.tool) : undefined
  return { ...plan, ...link, recovery, changed: recovery !== 'unchanged' || Boolean(link?.changed),
    rebootRequired: recovery === 'restored-reboot-required', revision: resourceRevision(after),
    ...(after ? { version: after.version, sha256: after.sha256, packageId: after.packageId, installer: after.installer } : {}) }
}

export async function manageSoftware(catalog: Catalog, resource: Resource, operation: Operation, options: SoftwareOptions) {
  if (options.elevate !== undefined && (options.elevate !== true || operation !== 'install' || options.interactive ||
      options.nonInteractive || options.asTool || (!options.dryRun && options.yes !== true))) {
    throw new CliError('--elevate requires a desktop MSI installation with --yes or --dry-run', EXIT.usage)
  }
  const paths = locations(catalog.site, resource)
  const { base, directory, backup, pending } = paths
  const preview = Boolean(options.dryRun || options.check)
  const coordinate = options.asTool ? 'tool:' + resource.slug : resource.coordinate
  if (resource.kind !== 'software') throw new CliError('Expected software:slug', EXIT.usage)
  if (options.force && options.expectPlanSha256 !== undefined) unsupported('Bound plans cannot force local replacement')
  const local = operation === 'uninstall' || operation === 'repair'
  if (local && (resource.version || options.packageId !== undefined || options.installer || options.productKey)) {
    throw new CliError('Use an unversioned software coordinate', EXIT.usage)
  }
  if (!preview) await mkdir(base, { recursive: true })
  const unlock = preview ? undefined : await lock(base, { realpath: false, lockfilePath: join(base, '.lock') })
  try {
    const interrupted = await hasDirectory(pending) || await hasDirectory(backup)
    if (operation === 'repair') return await repairSoftware(catalog, resource, coordinate, options)
    if (interrupted) throw new CliError('An interrupted operation needs recovery', EXIT.filesystem,
      { next: `astronhub repair ${coordinate}` })
    const installed = await readInstallation(catalog.site, resource)
    if (options.asTool && operation !== 'install' && !installed?.tool) invalid('This application is not installed as a CLI tool')
    if (operation !== 'install' && !installed) invalid('Software is not installed from this registry')
    if (installed && installed.status !== 'ok' && (!options.force || installed.native) &&
        !(operation === 'uninstall' && installed.native && installed.status === 'missing')) {
      if (options.expectPlanSha256 !== undefined) stalePlan()
      invalid(installed.native ? 'Native installation changed. Verify its identity and local files first.'
        : 'Local installation changed. Back up changes and use --force')
    }
    const common = { ok: true, coordinate, operation, dryRun: preview, currentVersion: installed?.version ?? null }
    if (operation === 'uninstall' && installed) {
      const intent = { operation, installer: installed.installer ?? 'archive', native: installed.native,
        packageId: installed.packageId, version: installed.version, sha256: installed.sha256,
        productKey: installed.native?.format === 'EXE' ? installed.native.id : null, requiresConfirmation: Boolean(installed.native) }
      const plan = { ...common, ...intent,
        ...softwareBinding(catalog.site, coordinate, directory, Boolean(installed.native), installed, intent, options) }
      if (preview) return { ...plan, changed: false }
      if (installed.native && !options.yes) throw new CliError('Native removal requires --yes', EXIT.usage, plan)
      const rebootRequired = installed.native ? await removeNative(installed.native, installed.uninstallHash) : false
      if (installed.tool) await unlinkTool(directory, installed.tool)
      await rm(directory, { recursive: true })
      return { ...plan, changed: true, rebootRequired, revision: resourceRevision(null) }
    }
    const detail = await catalog.software(resource.slug)
    const command = options.asTool || installed?.tool ? toolCommand(detail.cliCommand) : undefined
    if (installed?.tool && installed.tool.command !== command) invalid('CLI command changed. Uninstall the previous tool first')
    const pkg = selectPackage(detail, resource,
      options.packageId === undefined ? undefined : Number(options.packageId), options.versionRange, Boolean(command))
    if (options.expectedIntegrity && options.expectedIntegrity !== pkg.sha256) invalid('Software differs from lock')
    let selected: NativeOptions = options
    if (pkg.format === 'EXE') {
      if (pkg.installer) {
        if ((options.installer && options.installer !== pkg.installer) ||
          (options.productKey && options.productKey !== pkg.productKey)) invalid('Installer declaration mismatch')
        selected = { installer: pkg.installer, ...(pkg.productKey ? { productKey: pkg.productKey } : {}) }
      } else {
        // Caller flags can confirm a catalog declaration but cannot create one.
        throw new CliError('No declared EXE installer. Use --download-only', EXIT.usage,
          { code: 'UNSUPPORTED', supportedModes: ['download-only'], changed: false })
      }
    }
    const mode = installerFor(pkg.format, selected, installed?.native)
    if (options.interactive && !['msi', 'nsis', 'inno'].includes(mode)) {
      throw new CliError('--interactive requires a Windows MSI, NSIS or Inno Setup installer', EXIT.usage)
    }
    if (pkg.installer && !pkg.supportedModes.includes(options.interactive ? 'interactive' : 'unattended')) {
      unsupported('Unsupported installation mode')
    }
    if (options.elevate && mode !== 'msi') throw new CliError('--elevate requires a Windows MSI', EXIT.usage)
    const elevation = options.elevate ? { elevate: true } : {}
    const native = isNative(mode)
    if (installed && native !== Boolean(installed.native)) invalid('Uninstall before switching between portable and system packages')
    const intent = { operation, ...pkg, ...elevation, installer: mode, requiresConfirmation: native, command,
      productKey: selected.productKey ?? null, interactive: Boolean(options.interactive) }
    if (installed?.status === 'ok' && installed.packageId === pkg.packageId && installed.sha256 === pkg.sha256 &&
        (!command || installed.tool)) {
      if (installed.version !== pkg.version || (installed.installer && installed.installer !== mode) ||
          (installed.native?.format === 'EXE' && installed.native.id !== selected.productKey)) {
        invalid('Installed package metadata changed')
      }
      const binding = softwareBinding(catalog.site, coordinate, directory, native, installed, intent, options)
      const link = !preview && installed.tool ? await exposeTool(directory, installed.tool, directory, installed.tool) : {}
      return { ...common, ...intent, ...binding, changed: false, updateAvailable: false, ...link }
    }
    if (installed && operation === 'update' && !resource.version && !options.packageId &&
        !(valid(pkg.version) && valid(installed.version) && gt(pkg.version, installed.version))) {
      invalid('Use an explicit version or package ID to replace this release')
    }
    // Never run a system Node installer over nvm. A switch is not a package installation:
    // it cannot replace a managed receipt or satisfy a project/offline integrity pin.
    const nvm = native && options.context !== 'export' && isNodePackage(detail, pkg.packageId) && await detectNvm()
    if (nvm) {
      if (installed) invalid('Both nvm and a managed Node.js installation exist. Resolve the conflict before updating')
      if (options.context === 'project' || options.expectedIntegrity || catalog.forResource) {
        invalid('Cannot install a pinned native Node.js package alongside nvm. Use a portable runtime:node instead')
      }
      if (options.interactive && !preview) {
        throw new CliError('nvm detected; the Node.js installer wizard will not run', EXIT.usage, { next: 'xthub nvm list' })
      }
      const version = /^v?\d+$/.test(pkg.version) && satisfies(pkg.fullVersion, pkg.version) ? pkg.fullVersion : pkg.version
      const state = await nvm.list()
      const identity = { site: catalog.site, coordinate, host: 'nvm', scope: nvm.scope, path: nvm.path }
      const binding = bindResourcePlan(identity, state, { operation: 'use', pkg, version, ...elevation }, options.expectPlanSha256)
      const result = await useNvm(nvm, version, { ...options, dryRun: preview }, 'catalog', state)
      return { ...identity, ...binding, ...result, revision: result.changed ? resourceRevision(await nvm.list()) : binding.revision }
    }
    const plan = { ...common, ...intent, ...softwareBinding(catalog.site, coordinate, directory, native, installed, intent, options) }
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
        const productKey = selected.productKey ?? (previous?.format === 'EXE' ? previous.id : undefined)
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
      if (options.expectPlanSha256 !== undefined &&
        (await hasDirectory(pending) || await hasDirectory(backup) ||
          resourceRevision(await readInstallation(catalog.site, resource)) !== plan.revision)) stalePlan()
      if (installed && (!options.force || installed.native) && await inspectFiles(directory, installed) !== 'ok') {
        invalid('Installation changed during download')
      }
      let rebootRequired = false
      if (product) {
        await rename(temp, pending)
        try {
          const result = await applyNative(product, installerFile(pending, product), previous, undefined, options.interactive,
            options.elevate ? pkg.sha256 : undefined)
          rebootRequired = result.rebootRequired
          receipt.uninstallHash = result.uninstallHash
          await saveReceipt(pending, receipt)
        } catch (error) {
          if (error instanceof CliError && (error.details.cancelled || ['ELEVATION_FAILED', 'MSI_INTEGRITY_FAILED'].includes(String(error.details.code)))) {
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
      return { ...plan, ...exposure, changed: true, rebootRequired, native: product,
        revision: resourceRevision(await readInstallation(catalog.site, resource)) }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  } finally { await unlock?.() }
}
