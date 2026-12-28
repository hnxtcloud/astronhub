import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { lock } from 'proper-lockfile'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { parseResource, type Catalog, type CatalogOptions } from './catalog'
import { writeAtomic } from './local-files'
import { bindResourcePlan, resourceRevision, stalePlan } from './resource-plan'
import { download, selectPackage } from './software'
import { unpackSoftware } from './software-archive'
import { fingerprint } from './software-store'
import {
  activePrograms, invalid, listPrograms, locateBin, parseProgram, programDirectory, programRoot, readProgram,
  selections, validateBin, type ProgramKind, type ToolchainReceipt
} from './toolchain-store'
import { programEnvironment, runProgram, verifyRuntime } from './toolchain-process'

export interface ToolOptions extends CatalogOptions {
  expectPlanSha256?: string
  expectedIntegrity?: string
  versionRange?: string
  from?: string
  bin?: string
  packageId?: number
  dryRun?: boolean
  yes?: boolean
  nonInteractive?: boolean
  '--'?: string[]
}

async function programState(site: string, directory: string) {
  const { raw, project } = await selections(site)
  return { item: await readProgram(site, directory), raw, project }
}

function programTarget(site: string, coordinate: string, path: string) {
  return { site, coordinate, path, host: process.platform, scope: 'user' }
}

async function installProgram(catalog: Catalog, ref: ReturnType<typeof parseProgram>, options: ToolOptions) {
  const { kind, name } = ref
  const site = catalog.site
  const source = parseResource(options.from ?? 'software:' + name)
  if (source.kind !== 'software' || source.version) throw new CliError('Use --from software:slug without a version', EXIT.usage)
  if (options.bin !== undefined) validateBin(options.bin)
  const pkg = selectPackage(await catalog.software(source.slug), { ...source, ...(ref.version ? { version: ref.version } : {}) },
    options.packageId === undefined ? undefined : Number(options.packageId), options.versionRange)
  if (options.expectedIntegrity && options.expectedIntegrity !== pkg.sha256) invalid('Program differs from lock')
  if (!['ZIP', 'TAR_GZ', 'TAR_XZ'].includes(pkg.format)) invalid('Runtimes and tools require a portable ZIP or TAR package')
  parseProgram(kind, name + '@' + pkg.version)
  const directory = programDirectory(site, kind, name, pkg.version)
  const current = await programState(site, directory)
  const previous = current.item
  const target = programTarget(site, kind + ':' + name, directory)
  const binding = bindResourcePlan(target, current, { operation: 'install', source: source.coordinate, pkg, bin: options.bin },
    options.expectPlanSha256)
  const plan = { ok: true, operation: 'install', ...target, ...binding, source: source.coordinate, ...pkg,
    dryRun: Boolean(options.dryRun), directory, requiresConfirmation: true }
  if (previous) {
    if (previous.status !== 'ok' || previous.sha256 !== pkg.sha256 || previous.source !== source.coordinate ||
      previous.packageId !== pkg.packageId || (options.bin && options.bin !== previous.bin)) {
      invalid('Version already exists with different or modified content')
    }
    return { ...plan, changed: false, executable: previous.executable }
  }
  if (options.dryRun) return { ...plan, changed: false, bin: options.bin ?? 'auto' }
  if (!options.yes) throw new CliError('Confirm the program installation and runtime version check with --yes', EXIT.usage, plan)
  const stage = join(programRoot(site), '.stage-' + randomUUID())
  await mkdir(stage, { mode: 0o700 })
  try {
    const archive = join(stage, 'package')
    const app = join(stage, 'app')
    await download(catalog, pkg, archive)
    await unpackSoftware(archive, app, pkg.format)
    await rm(archive)
    const bin = await locateBin(app, kind, name, options.bin)
    const receipt: ToolchainReceipt = {
      site, kind, name, source: source.coordinate, version: pkg.version, packageId: pkg.packageId,
      sha256: pkg.sha256, fingerprint: await fingerprint(app), installedAt: new Date().toISOString(), bin
    }
    if (kind === 'runtime') {
      await verifyRuntime({ kind, name, version: pkg.version, executable: join(app, bin) })
      if (await fingerprint(app) !== receipt.fingerprint) invalid('Runtime files changed during verification')
    }
    await writeFile(join(stage, 'receipt.json'), JSON.stringify(receipt), { mode: 0o600, flag: 'wx' })
    if (resourceRevision(await programState(site, directory)) !== binding.revision) stalePlan()
    await rename(stage, directory)
    return { ...plan, changed: true, revision: resourceRevision(await programState(site, directory)),
      executable: join(directory, 'app', bin) }
  } finally { await rm(stage, { force: true, recursive: true }) }
}

export async function manageProgram(catalog: Catalog, kind: ProgramKind, action: string, spec: string | undefined, options: ToolOptions) {
  const { site } = catalog
  const dryRun = Boolean(options.dryRun)
  if (options.expectPlanSha256 !== undefined && !['install', 'use', 'unuse', 'remove'].includes(action)) {
    throw new CliError('Plan validation requires a program mutation', EXIT.usage)
  }
  if (action !== 'install' && (options.bin || options.from || options.packageId !== undefined)) {
    throw new CliError('Source, package and executable selection require install', EXIT.usage)
  }
  if (action !== 'exec' && options['--']?.length) throw new CliError('Only exec accepts arguments following --', EXIT.usage)
  if (action === 'search') return catalog.search(spec ?? '', { ...options, type: 'software' })
  if (action === 'list' || action === 'env') {
    if (spec) throw new CliError('Unexpected program name', EXIT.usage)
    if (action === 'list') return { ok: true, items: await listPrograms(site, kind) }
    return { ok: true, env: programEnvironment(await activePrograms(site)) }
  }
  if (!['install', 'use', 'remove', 'unuse', 'which', 'exec'].includes(action)) {
    throw new CliError('Expected search, install, list, use, unuse, which, env, exec or remove', EXIT.usage)
  }
  const ref = parseProgram(kind, spec)
  const coordinate = kind + ':' + ref.name
  const root = programRoot(site)
  const mutate = !dryRun && !['which', 'exec'].includes(action)
  if (mutate) await mkdir(root, { recursive: true })
  const release = mutate ? await lock(root, { realpath: false, lockfilePath: join(root, '.lock') }) : undefined
  try {
    if (action === 'install') return await installProgram(catalog, ref, options)
    const { file, raw, selected, defaults, project } = await selections(site)
    if (project[coordinate] && ['use', 'unuse'].includes(action)) {
      invalid('The project selects this program. Change astronhub.yaml and sync the project')
    }
    const currentVersion = selected[coordinate]
    const version = ref.version ?? currentVersion
    if (!version || (!ref.version && ['use', 'remove'].includes(action))) {
      throw new CliError('Select an installed version explicitly with name@version', EXIT.usage)
    }
    const directory = programDirectory(site, kind, ref.name, version)
    const item = await readProgram(site, directory)
    const target = programTarget(site, coordinate, directory)
    const binding = bindResourcePlan(target, { item, raw, project }, { action, version }, options.expectPlanSha256)
    const plan = { ok: true, operation: action, dryRun, ...target, ...binding, sha256: item?.sha256, packageId: item?.packageId,
      currentVersion: currentVersion ?? null, version }
    const revision = async () => resourceRevision(await programState(site, directory))
    if (action === 'unuse') {
      if (version !== currentVersion) invalid('Version is not selected')
      delete defaults[coordinate]
      if (!dryRun) await writeAtomic(file, JSON.stringify(defaults), raw)
      return { ...plan, changed: !dryRun, revision: dryRun ? binding.revision : await revision() }
    }
    if (item?.status !== 'ok') invalid('Program is absent or has local changes')
    const result = { ...plan, executable: item.executable }
    if (action === 'remove') {
      if (version === currentVersion || version === defaults[coordinate]) invalid('Deselect this version before removal')
      if (!dryRun && !options.yes) throw new CliError('Confirm program removal with --yes', EXIT.usage, result)
      if (!dryRun) await rm(directory, { recursive: true })
      return { ...result, changed: !dryRun, revision: dryRun ? binding.revision : await revision() }
    }
    if (action === 'use') {
      const changed = !dryRun && currentVersion !== version
      if (changed) await writeAtomic(file, JSON.stringify({ ...defaults, [coordinate]: version }), raw)
      return { ...result, changed, revision: changed ? await revision() : binding.revision }
    }
    if (action === 'which' || dryRun) return result
    const output = await runProgram(item, options['--'] ?? [], await activePrograms(site), false, !options.json && !options.nonInteractive)
    if (output.exitCode) process.exitCode = output.exitCode
    if (!options.json) {
      process.stdout.write(output.stdout)
      process.stderr.write(output.stderr)
      return undefined
    }
    return { ...result, ...output, ok: output.exitCode === 0 }
  } finally { await release?.() }
}
