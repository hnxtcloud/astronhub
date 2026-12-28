import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { lock } from 'proper-lockfile'
import { valid } from 'semver'
import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { configPath } from './config'
import { readOptional, writeAtomic } from './local-files'
import { dependencySource, fail, packageName, searchDependencies, verifyPackage, versions } from './dependency-registry'
import { selection, sha, snapshot, type Selection } from './dependency-project'
import { stageProject, verifyInstalled, verifyLock, withManager } from './dependency-manager'

export interface DependencyOptions {
  registry?: string; source?: string; version?: string; operation?: string; pm?: string; workspace?: string
  save?: string; scripts?: string; page?: string | number; limit?: string | number
  planId?: string; expect?: string; yes?: boolean; json?: boolean
}

const lifetime = 300
const savedPlan = z.object({ input: selection, digest: z.string(), root: z.string(), expires: z.number(),
  revision: z.string(), sourceRevision: z.string(), integrity: z.string() }).strict()
type Saved = z.infer<typeof savedPlan>
const stale = (): never => fail('STALE_PLAN', EXIT.validation)
const invalid = (): never => fail('INVALID_ARGUMENT', EXIT.usage)
const location = (id: string) => join(dirname(configPath()), 'dependency-plans', id + '.json')

async function checkCacheLocation(root: string) {
  // Resolve the nearest existing parent too, in case HOME is a junction.
  let path = resolve(dirname(location('plan')))
  for (;;) {
    const existing = await realpath(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (existing) {
      const rel = relative(root, existing)
      if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) fail('UNSUPPORTED', EXIT.validation)
      return
    }
    if (dirname(path) === path) return invalid()
    path = dirname(path)
  }
}

async function save(plan: Omit<Saved, 'expires'>) {
  const planId = randomUUID()
  const expires = Date.now() + lifetime * 1000
  const path = location(planId)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  for (const name of await readdir(dirname(path))) {
    if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue
    const old = join(dirname(path), name)
    const file = await stat(old).catch(() => undefined)
    if (file && file.mtimeMs + lifetime * 1000 < Date.now()) await unlink(old).catch(() => undefined)
  }
  await writeFile(path, JSON.stringify({ ...plan, expires }), { mode: 0o600, flag: 'wx' })
  return { planId, expiresIn: lifetime }
}

function checkSpec(input: Selection) {
  packageName(input.name)
  if (valid(input.version) !== input.version) invalid()
}

async function change(input: Selection, saved?: Saved) {
  checkSpec(input)
  const project = await snapshot(input)
  const { root, workspace, path, lockPath, revision } = project
  await checkCacheLocation(root)
  if (saved && saved.revision !== revision) stale()
  const source = await dependencySource(input.registry)
  const sourceRevision = sha(JSON.stringify(source))!
  if (saved && saved.sourceRevision !== sourceRevision) stale()
  const previousLock = project.files.get(lockPath)
  if (previousLock !== undefined) verifyLock(previousLock, input, project, undefined, source.registry)
  const integrity = await verifyPackage(source.registry, input.name, input.version)
  if (saved && integrity !== saved.integrity) fail('INTEGRITY_MISMATCH', EXIT.validation)
  return withManager(input.pm, source.registry, async manager => {
    await stageProject(manager.stage, project)
    await manager.install(manager.stage, true, true)
    const lockfile = await readFile(join(manager.stage, lockPath), 'utf8')
    verifyLock(lockfile, input, project, integrity, source.registry)
    const files = [
      { path, role: 'manifest', before: sha(project.files.get(path)), after: sha(project.after)! },
      { path: lockPath, role: 'lock', before: sha(project.files.get(lockPath)), after: sha(lockfile)! }
    ]
    const plan = {
      root, workspace, revision, pm: input.pm, pmVersion: manager.version, ...source,
      operation: input.operation, save: input.save, scripts: input.scripts, field: project.field,
      package: { name: input.name, previous: project.previous, version: input.version, integrity },
      files, effects: project.workspaces.map(dir => posix.join(dir, 'node_modules')),
      ...(input.scripts === 'allow' ? { warning: 'Lifecycle scripts can run arbitrary code and modify other files.' } : {})
    }
    const digest = sha(JSON.stringify(plan))!
    if (!saved) return { ok: true, dryRun: true, ...plan, digest,
      ...await save({ input, root, digest, revision, sourceRevision, integrity }) }
    if (digest !== saved.digest || saved.expires <= Date.now()) stale()
    const current = await dependencySource(input.registry)
    if (JSON.stringify(source) !== JSON.stringify(current) || (await snapshot(input)).revision !== revision ||
        saved.expires <= Date.now()) stale()
    let started = false
    try {
      for (const file of files) {
        const next = file.role === 'lock' ? lockfile : project.after
        if (file.before === file.after) continue
        await writeAtomic(join(root, file.path), next, project.files.get(file.path),
          { preservePermissions: file.before !== null })
        started = true
      }
      started = true
      await manager.install(root, false, input.scripts === 'deny')
      await verifyInstalled(project, input)
      for (const [name, expected] of new Map([...project.files, [path, project.after], [lockPath, lockfile]])) {
        if (await readOptional(join(root, name)) !== expected) stale()
      }
      return { ok: true, dryRun: false, changed: true, digest, workspace, name: input.name, version: input.version,
        integrity, scripts: input.scripts, files: files.map(({ path, after }) => ({ path, after })) }
    } catch (error) {
      if (started) fail('PARTIAL_WRITE', EXIT.filesystem, files)
      throw error
    }
  })
}

async function apply(options: DependencyOptions) {
  const { planId, expect } = options
  if (options.yes !== true || typeof planId !== 'string' || !/^[a-f0-9-]{36}$/.test(planId) ||
    typeof expect !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(expect)) return invalid()
  const root = await realpath(process.cwd())
  await checkCacheLocation(root)
  const release = await lock(root, { lockfilePath: join(root, '.xthub-dependency.lock'), stale: 60_000, retries: 0 })
    .catch(() => fail('LOCK_CONFLICT', EXIT.validation))
  try {
    const file = location(planId)
    const data = await readOptional(file)
    if (!data) return stale()
    const saved = savedPlan.parse(JSON.parse(data))
    if (saved.root !== root || saved.digest !== expect || saved.expires <= Date.now()) return stale()
    await unlink(file).catch(stale)
    return await change(saved.input, saved)
  } finally { await release() }
}

export async function dependencyCommand(action: string, input: string[], options: DependencyOptions) {
  try {
    const common = ['json', 'quiet', 'q', 'nonInteractive', '--']
    const allowed: Record<string, string[]> = {
      search: ['registry', 'source', 'page', 'limit'], versions: ['registry', 'source', 'version'],
      plan: ['registry', 'source', 'pm', 'operation', 'save', 'workspace', 'version', 'scripts'],
      apply: ['planId', 'expect', 'yes', 'y']
    }
    if (!Object.hasOwn(allowed, action) || Object.entries(options).some(([k, v]) =>
      (!common.includes(k) && !allowed[action]!.includes(k)) || (Array.isArray(v) && (k !== '--' || v.length)))) return invalid()
    if (action === 'apply') return input.length ? invalid() : await apply(options)
    if (options.source !== undefined && options.source !== 'npmRegistry') return invalid()
    const { registry, version } = options
    if (registry !== undefined && (typeof registry !== 'string' || !registry)) return invalid()
    if (version !== undefined && (typeof version !== 'string' || valid(version) !== version)) return invalid()
    if (action === 'search') {
      const term = input.join(' ').trim()
      const page = Number(options.page ?? 0)
      const limit = Number(options.limit ?? 20)
      if (!term || term.length > 160 || /\p{Cc}/u.test(term) || !Number.isSafeInteger(page * limit) ||
        !Number.isSafeInteger(page) || page < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) return invalid()
      return await searchDependencies((await dependencySource(registry)).registry, term, page, limit)
    }
    if (input.length !== 1) return invalid()
    const name = packageName(input[0]!)
    if (action === 'versions') return await versions((await dependencySource(registry)).registry, name, version)
    const result = selection.safeParse({ name, version, registry, pm: options.pm,
      operation: options.operation, workspace: options.workspace ?? '.', save: options.save, scripts: options.scripts ?? 'deny' })
    if (!result.success) return invalid()
    return await change(result.data)
  } catch (error) {
    if (error instanceof CliError) {
      if (error.details.code) throw error
      if (error.message.includes('HTTP 401')) fail('AUTH_EXPIRED', EXIT.auth)
      if (error.message.includes('HTTP 403')) fail('FORBIDDEN', EXIT.auth)
      if (error.exitCode === EXIT.network) fail('OFFLINE', EXIT.network)
      if (error.exitCode === EXIT.usage) return invalid()
      if (error.exitCode === EXIT.validation) return stale()
    }
    fail('FILE_ACCESS', EXIT.filesystem)
  }
}
