import { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { z } from 'zod'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import type { Catalog, CatalogOptions } from './catalog'
import { inventory } from './inventory'
import { digest, readOptional, writeAtomic } from './local-files'
import {
  invalid, lockSchema, manifestPath, parseManifest, platform, projectLockPath, reference, type Pin
} from './manifest'
import { capture, OfflineCatalog, sha256, snapshot, type Snapshot } from './offline-catalog'
import { authenticated, generateKeys, keyId, readKey, signed } from './offline-signatures'
import { projectCommand, verifiedPins } from './project'
import { projectResource, projectStatus } from './project-resource'
import { hashFile } from './software-archive'

export interface OfflineOptions extends CatalogOptions {
  signingKey?: string
  trustedSource?: string
  trustedReviewer?: string
  expectedDigest?: string
  yes?: boolean
  dryRun?: boolean
}

type Project = ReturnType<typeof parseManifest>
const source = z.object({
  version: z.literal(1), exportedAt: z.string(), handle: z.string().min(1), sourceKey: sha256, manifest: z.string(),
  lock: lockSchema, entries: z.array(snapshot).max(200)
}).strict()
const approval = z.object({
  version: z.literal(1), digest: sha256, sourceKey: sha256, reviewerKey: sha256, approved: z.literal(true), reviewedAt: z.string()
}).strict()

function standalone(raw: string) {
  const project = parseManifest(raw)
  if (project.organization) invalid('Organization-managed projects require online authorization')
  if (!project.ordered.length) invalid('No resources to distribute')
  return project
}

function pins(raw: string, project: Project, site: string) {
  const result = verifiedPins(raw, project, site)
  if (lockSchema.parse(JSON.parse(raw)).environment) invalid('Organization-managed locks require online authorization')
  return result
}

// The manifest parser has already topologically sorted the DAG. Report all
// missing prerequisites, even those several levels below a dependent node.
function report(project: Project, failures: Map<string, string>) {
  const closure = new Map<string, string[]>()
  const items = project.ordered.map(entry => {
    const { id, needs } = entry
    const dependencies = [...new Set(needs.flatMap(dep => [...closure.get(dep)!, dep]))]
    closure.set(id, dependencies)
    const blockedBy = dependencies.filter(dep => failures.has(dep))
    const issue = failures.get(id)
    return { id, ref: entry.ref, agent: entry.agent, from: entry.from, bin: entry.bin, profile: entry.profile,
      bearerEnv: entry.bearerEnv, needs, dependencies, blockedBy, issue,
      status: issue ? 'unavailable' : blockedBy.length ? 'blocked' : 'ready' }
  })
  return { ok: !failures.size, missing: [...failures.keys()], items }
}

async function account(catalog: Catalog) {
  if (!catalog.credentialForSite(catalog.site)) throw new CliError('Log in to collect resources', EXIT.auth)
  const identity = await catalog.skillClient().whoami()
  if (!identity?.handle || typeof identity.handle !== 'string') throw new CliError('Missing registry identity', EXIT.auth)
  return identity.handle
}

async function exportProject(catalog: Catalog, directory: string | undefined, options: OfflineOptions) {
  const original = await readOptional(manifestPath())
  if (!original) invalid('Export requires astronhub.yaml')
  const project = standalone(original)
  const lock = await readOptional(projectLockPath())
  const previous = lock === undefined ? undefined : pins(lock, project, catalog.site)
  const signingKey = directory ? await readKey(options.signingKey, 'signing-key') : undefined
  const handle = await account(catalog)
  const failures = new Map<string, string>()
  const entries: Snapshot[] = []
  const resources: Pin[] = []
  for (const [index, entry] of project.ordered.entries()) {
    try {
      const pin = await projectResource(catalog, entry, previous?.[index], 'export')
      if (directory) {
        const record = await capture(catalog, entry, pin, directory)
        // Confirm the projected metadata still resolves to the exact same pin.
        await projectResource(new OfflineCatalog(catalog.site, directory, [record], [pin]), entry, pin, 'export')
        entries.push(record)
      }
      resources.push(pin)
    } catch (error) {
      failures.set(entry.id, error instanceof CliError ? error.message : 'Cannot collect resource')
    }
  }
  const summary = { ...report(project, failures), handle, site: catalog.site, resources }
  if (failures.size || !directory || !signingKey) return { ...summary, changed: false }
  if (await readOptional(manifestPath()) !== original || await readOptional(projectLockPath()) !== lock) {
    invalid('Project changed during export')
  }
  const manifest = stringify(project.definition)
  if (standalone(manifest).manifestHash !== project.manifestHash) invalid('Cannot normalize project manifest')
  const statement = source.parse({ version: 1, exportedAt: new Date().toISOString(), handle, sourceKey: keyId(signingKey), manifest,
    lock: { version: 1, site: catalog.site, platform, manifestHash: project.manifestHash, resources }, entries })
  const raw = signed('source', statement, signingKey)
  await writeFile(join(directory, 'source.json'), raw, { flag: 'wx', mode: 0o600 })
  return { ...summary, changed: true, digest: digest(raw), sourceKey: keyId(signingKey), review: 'pending' }
}

async function createOutput(catalog: Catalog, action: string, directory: string, options: OfflineOptions) {
  const exists = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (exists) invalid('Choose a new directory for ' + action)
  if (options.dryRun) return action === 'keygen' ? { ok: true, changed: false } : exportProject(catalog, undefined, options)
  const parent = dirname(directory)
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(join(parent, '.astronhub-export-'))
  try {
    const result = action === 'keygen'
      ? { ok: true, changed: true, keyId: await generateKeys(stage) }
      : await exportProject(catalog, stage, options)
    if (result.ok) await rename(stage, directory)
    return result
  } finally { await rm(stage, { recursive: true, force: true }) }
}

async function inspect(site: string, directory: string, options: OfflineOptions) {
  if (!(await lstat(directory)).isDirectory()) invalid('Expected an offline directory')
  const key = await readKey(options.trustedSource, 'trusted-source', directory)
  const { statement, sha256: digest } = await authenticated(directory, 'source', key)
  if (options.expectedDigest !== undefined && options.expectedDigest !== digest) {
    invalid('Offline digest changed. Inspect the bundle again')
  }
  const parsed = source.safeParse(statement)
  if (!parsed.success || parsed.data.sourceKey !== keyId(key)) invalid('Invalid offline manifest')
  const { manifest, lock, entries, handle, exportedAt } = parsed.data
  const project = standalone(manifest)
  const resources = pins(JSON.stringify(lock), project, site)
  if (entries.length !== resources.length) invalid('Incomplete offline resource index')
  const failures = new Map<string, string>()
  const files = new Set(['source.json', 'review.json'])
  const assets = []
  for (const [index, record] of entries.entries()) {
    const { id, asset } = record
    const pin = resources[index]!
    const kind = reference(project.ordered[index]!).kind
    if (pin.id !== id || Boolean(asset) !== (kind !== 'mcp') || Boolean(record.skillVersionId) !== (kind === 'skill') ||
        (asset && kind !== 'skill' && asset.sha256 !== pin.integrity)) invalid('Offline resource differs from the lock')
    if (!asset) continue
    files.add(asset.sha256)
    assets.push({ id, sha256: asset.sha256, byteSize: asset.byteSize })
    const file = join(directory, asset.sha256)
    try {
      const stat = await lstat(file)
      if (!stat.isFile() || stat.size !== asset.byteSize || (await hashFile(file)).toString('hex') !== asset.sha256) {
        failures.set(id, 'Integrity mismatch')
      }
    } catch { failures.set(id, 'Missing or unreadable file') }
  }
  const names = await readdir(directory)
  if (names.some(name => !files.has(name))) invalid('Unexpected file in offline directory')
  const summary = { ...report(project, failures), site, platform, digest, sourceKey: keyId(key), exportedAt,
    handle, resources, assets, review: names.includes('review.json') ? 'unverified' : 'pending' }
  return { summary, project, manifest, lock, catalog: new OfflineCatalog(site, directory, entries, resources) }
}

type Bundle = Awaited<ReturnType<typeof inspect>>

// Refill is the only operation on an existing bundle allowed to use the
// registry. A reissued ZIP with matching extracted files still needs a fresh
// export and review if its original archive digest changed.
async function refill(catalog: Catalog, directory: string, bundle: Bundle, options: OfflineOptions) {
  const { summary, project, lock } = bundle
  if (!summary.missing.length || options.dryRun) return { ...summary, changed: false }
  if (!options.yes) throw new CliError('Confirm restoring missing or damaged files with --yes', EXIT.usage)
  const refilledBy = await account(catalog)
  const stage = await mkdtemp(join(dirname(directory), '.astronhub-refill-'))
  const collected = new Set<string>()
  try {
    for (const [index, entry] of project.ordered.entries()) {
      if (!summary.missing.includes(entry.id)) continue
      const expected = summary.assets.find(item => item.id === entry.id)
      if (!expected || collected.has(expected.sha256)) continue
      const file = join(directory, expected.sha256)
      const prior = await lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })
      if (prior && !prior.isFile()) invalid('Refusing to replace a link or special file')
      const { asset } = await capture(catalog, entry, lock.resources[index]!, stage)
      if (asset?.sha256 !== expected.sha256 || asset.byteSize !== expected.byteSize) {
        invalid('Original archive no longer available for ' + entry.id)
      }
      collected.add(expected.sha256)
    }
    if (digest(await readOptional(join(directory, 'source.json')) ?? '') !== summary.digest) invalid('Offline bundle changed')
    for (const hash of collected) await rename(join(stage, hash), join(directory, hash))
    const after = await inspect(catalog.site, directory, { ...options, expectedDigest: summary.digest })
    return { ...after.summary, changed: true, restored: summary.missing, refilledBy }
  } finally { await rm(stage, { recursive: true, force: true }) }
}

async function approvalStatus(directory: string, bundle: Bundle, options: OfflineOptions) {
  const { summary } = bundle
  const key = await readKey(options.trustedReviewer, 'trusted-reviewer', directory)
  if (keyId(key) === summary.sourceKey) invalid('Source and reviewer must use separate keys')
  if (summary.review === 'pending') invalid('Offline bundle requires independent approval')
  const { statement } = await authenticated(directory, 'review', key)
  const result = approval.safeParse(statement)
  if (!result.success || result.data.digest !== summary.digest || result.data.sourceKey !== summary.sourceKey ||
      result.data.reviewerKey !== keyId(key)) {
    invalid('Approval does not match this offline bundle')
  }
  return { review: 'approved', reviewerKey: keyId(key), reviewedAt: result.data.reviewedAt }
}

async function approve(directory: string, bundle: Bundle, options: OfflineOptions) {
  const { summary } = bundle
  const key = await readKey(options.signingKey, 'signing-key', directory)
  if (keyId(key) === summary.sourceKey) invalid('Source and reviewer must use separate keys')
  if (summary.review !== 'pending') invalid('A review already exists. Verify it with --trusted-reviewer')
  if (options.dryRun) return { ...summary, changed: false }
  if (!options.yes) throw new CliError('Inspect the bundle, then confirm approval with --yes', EXIT.usage)
  const reviewedAt = new Date().toISOString()
  const statement = { version: 1, digest: summary.digest, sourceKey: summary.sourceKey, reviewerKey: keyId(key), approved: true, reviewedAt }
  await writeFile(join(directory, 'review.json'), signed('review', statement, key), { flag: 'wx', mode: 0o600 })
  return { ...summary, changed: true, review: 'approved', reviewerKey: keyId(key), reviewedAt }
}

async function matchProject(bundle: Bundle) {
  const { project, catalog, lock } = bundle
  const manifestFile = await readOptional(manifestPath())
  const lockFile = await readOptional(projectLockPath())
  if (manifestFile !== undefined && standalone(manifestFile).manifestHash !== project.manifestHash) {
    invalid('Local astronhub.yaml differs from the approved project')
  }
  if (lockFile !== undefined && JSON.stringify(pins(lockFile, project, catalog.site)) !== JSON.stringify(lock.resources)) {
    invalid('Local astronhub.lock differs from the approved project')
  }
  return { manifestFile, lockFile }
}

async function consume(bundle: Bundle, action: string, options: OfflineOptions) {
  const { catalog, project, lock, manifest } = bundle
  const { manifestFile, lockFile } = await matchProject(bundle)
  if (action === 'verify') {
    if (manifestFile === undefined || lockFile === undefined) invalid('Offline project is not installed')
    return projectCommand(catalog, 'doctor', {})
  }
  if (!options.dryRun && !options.yes) throw new CliError('Preview installation with --dry-run and confirm with --yes', EXIT.usage)
  const installed = await inventory(catalog.site)
  const failures = new Map<string, string>()
  const required: string[] = []
  for (const [index, entry] of project.ordered.entries()) {
    try {
      const pin = await projectResource(catalog, entry, lock.resources[index]!)
      const { status } = await projectStatus(entry, pin, installed)
      if (status !== 'ready') required.push(entry.id)
      if (!['ready', 'missing', 'uninstalled', 'different-version'].includes(status)) failures.set(entry.id, status)
    } catch (error) {
      failures.set(entry.id, error instanceof CliError ? error.message : 'Cannot plan installation')
    }
  }
  if (failures.size || options.dryRun) return { ...report(project, failures), required, changed: false }
  if (manifestFile === undefined) await writeAtomic(manifestPath(), manifest, undefined)
  if (lockFile === undefined) await writeAtomic(projectLockPath(), JSON.stringify(lock, null, 2) + '\n', undefined)
  const plan = await projectCommand(catalog, 'plan', {})
  if (!plan.ok) return plan
  await matchProject(bundle)
  return projectCommand(catalog, 'setup', { yes: true, expectedPlan: plan.planId })
}

export async function offlineCommand(catalog: Catalog, action: string, path: string, options: OfflineOptions) {
  const directory = resolve(path)
  const base = { action, directory, dryRun: Boolean(options.dryRun) }
  if (options.expectedDigest !== undefined && !['refill', 'review', 'install'].includes(action)) {
    throw new CliError('--expected-digest applies to refill, review and install', EXIT.usage)
  }
  if (action === 'keygen' || action === 'export') return { ...base, ...await createOutput(catalog, action, directory, options) }
  if (!['inspect', 'refill', 'review', 'install', 'verify'].includes(action)) {
    throw new CliError('Expected keygen, export, inspect, refill, review, install or verify', EXIT.usage)
  }
  const bundle = await inspect(catalog.site, directory, options)
  if (action === 'refill') return { ...base, ...await refill(catalog, directory, bundle, options) }
  if (!bundle.summary.ok) return { ...base, ...bundle.summary, changed: false }
  if (action === 'review') return { ...base, ...await approve(directory, bundle, options) }
  const review = action === 'inspect' && !options.trustedReviewer ? {} : await approvalStatus(directory, bundle, options)
  if (action === 'inspect') return { ...base, ...bundle.summary, ...review }
  const project = await consume(bundle, action, options)
  return { ...base, ...bundle.summary, ...review, ok: project.ok, project }
}
