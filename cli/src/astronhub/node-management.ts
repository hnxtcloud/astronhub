import { compare, satisfies, valid } from 'semver'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { Catalog, parseResource } from './catalog'
import { stalePlan } from './resource-plan'
import { inspectNode } from './node-environment'
import { nodeVersion, useNvm, type NvmOptions } from './nvm'
import { isNodePackage, manageSoftware, selectPackage } from './software'
import { manageProgram, type ToolOptions } from './toolchain'

export interface NodeManagementOptions extends NvmOptions, ToolOptions { portable?: boolean }

type Detail = Awaited<ReturnType<Catalog['software']>>

// A site may display "24" while publishing "24.19.0" as the Windows package version.
// Compare the exact versions, then pin the original release, package and digest for installation.
export function selectNodePackage(detail: Detail, version: string, options: NodeManagementOptions) {
  const source = parseResource(options.from ?? 'software:node')
  const matches = (detail.releases ?? []).flatMap(release => (release.packages ?? []).flatMap(pkg => {
    const display = release.displayVersion
    const exact = valid(pkg.originalFullVersion || display)
    const format = pkg.format?.toUpperCase()
    if (!display || !exact || !satisfies(exact, version) ||
      !(options.portable ? ['ZIP', 'TAR_GZ', 'TAR_XZ'].includes(format ?? '') && valid(display) === exact
        : format === 'MSI')) return []
    return [{ ...release, displayVersion: exact, packages: [pkg] }]
  }))
  if (!matches.length) throw new CliError(options.portable
    ? 'A portable Node.js ZIP or TAR with an exact version is required'
    : 'No Windows Node.js MSI matches this version. Check --from or use --portable', EXIT.validation)
  const pkg = selectPackage({ ...detail, releases: matches }, source,
    options.packageId === undefined ? undefined : Number(options.packageId))
  const release = detail.releases?.find(item => item.packages?.some(file => file.id === pkg.packageId))
  if (!release?.displayVersion) throw new CliError('Missing Node.js release version', EXIT.validation)
  return { pkg, resource: { ...source, version: release.displayVersion } }
}

async function installNode(version: string, options: NodeManagementOptions) {
  const source = parseResource(options.from ?? 'software:node')
  if (source.kind !== 'software' || source.version) throw new CliError('Use --from software:slug without a version', EXIT.usage)
  if (!options.portable && process.platform !== 'win32') {
    throw new CliError('Use nvm or --portable outside Windows', EXIT.usage)
  }
  const catalog = await Catalog.connect(options)
  const detail = await catalog.software(source.slug)
  const { pkg, resource } = selectNodePackage(detail, version, options)
  const pinned = { ...options, packageId: pkg.packageId, expectedIntegrity: pkg.sha256 }
  if (options.portable) {
    return manageProgram(catalog, 'runtime', 'install', 'node@' + resource.version, pinned)
  }
  if (!isNodePackage(detail, pkg.packageId)) {
    throw new CliError('The selected MSI is not identified as Node.js', EXIT.validation)
  }
  const result = await manageSoftware(catalog, resource, 'install', pinned)
  if (options.dryRun) return result
  const { report } = await inspectNode()
  return { ...result, environment: report,
    ...(report.node.version !== pkg.version || !report.npm.version
      ? { next: 'Reopen the terminal and run xthub node doctor to verify Node.js and npm on PATH' } : {}) }
}

export async function nodeManagement(action: string, input: string | undefined, options: NodeManagementOptions,
  inspect = inspectNode) {
  if (!['doctor', 'setup', 'use', 'repair'].includes(action) ||
      (action === 'use' && !input) || (action === 'doctor' && input !== undefined)) {
    throw new CliError('Use xthub node doctor, setup [version], repair [version] or use <version>', EXIT.usage)
  }
  const sourceSelected = options.from !== undefined || options.packageId !== undefined
  if ((action === 'doctor' || action === 'use') && (options.portable || sourceSelected) ||
      options.elevate && (options.elevate !== true || options.nonInteractive || options.portable || action === 'doctor') ||
      options.portable !== undefined && options.portable !== true ||
      options.yes !== undefined && options.yes !== true) {
    throw new CliError('Invalid Node.js action or incompatible installation options', EXIT.usage)
  }
  const requested = nodeVersion(input ?? '24')
  if (options.portable) return installNode(requested, options)
  const { report, manager, state, blocker } = await inspect()
  if (action === 'doctor') return { ok: true, operation: 'doctor', changed: false, ...report }
  if (blocker) throw new CliError('Resolve the nvm conflict before modifying the default Node.js installation', EXIT.validation,
    { code: blocker, environment: report, next: 'Check NVM_HOME, NVM_SYMLINK and PATH, or use xthub node setup --portable' })
  const current = report.node.version
  const compatible = current && (input ? satisfies(current, requested) : compare(current, '24.0.0') >= 0)
  if (action !== 'use' && options.packageId === undefined && compatible && report.npm.version) {
    if (options.expectPlanSha256 !== undefined) stalePlan()
    return { ok: true, operation: action, dryRun: Boolean(options.dryRun), changed: false, version: current, environment: report }
  }
  // Never downgrade a newer runtime just because its npm component is missing.
  const target = !input && current && compatible && options.packageId === undefined ? current : requested
  if (manager) {
    if (sourceSelected) throw new CliError('nvm detected. Omit the catalog source to use nvm or specify --portable', EXIT.usage)
    const result = await useNvm(manager, target, options, 'nvm', state)
    if (options.dryRun || manager.scope === 'new-shells') return result
    const environment = result.changed ? (await inspect()).report : report
    if (environment.node.version !== result.version || !environment.npm.version) {
      throw new CliError('Node.js or npm failed verification after the nvm selection', EXIT.validation, {
        code: 'NODE_VERIFICATION_FAILED', changed: result.changed, environment,
        next: 'Check PATH and the selected npm installation, or use xthub node setup --portable'
      })
    }
    return { ...result, environment }
  }
  if (action === 'use') throw new CliError('No existing nvm installation found. Use xthub node setup', EXIT.validation)
  return installNode(target, options)
}
