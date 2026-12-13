import { access, constants, lstat, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { configPath } from './config'
import { digest, readOptional, writeAtomic } from './local-files'
import type { Pin } from './manifest'
import { fingerprint, hasDirectory } from './software-store'
import type { Program } from './toolchain-process'

export type ProgramKind = Program['kind']
const name = z.string().regex(/^[a-z][a-z0-9_-]*$/)
const version = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/)
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const receipt = z.object({
  site: z.string(), kind: z.enum(['runtime', 'tool']), name, version, source: z.string(),
  packageId: z.number().int().positive(), sha256: sha, fingerprint: sha, bin: z.string(), installedAt: z.string()
})
export type ToolchainReceipt = z.infer<typeof receipt>

export function invalid(message: string): never { throw new CliError(message, EXIT.validation) }
export function parseProgram(kind: ProgramKind, spec?: string) {
  const parts = spec?.split('@') ?? []
  const key = parts[0]
  if (!key || !name.safeParse(key).success || parts.length > 2 || (parts.length === 2 && !version.safeParse(parts[1]).success)) {
    throw new CliError('Expected a name with an optional exact @version', EXIT.usage)
  }
  if (kind === 'runtime' && !['node', 'python', 'java'].includes(key)) {
    throw new CliError('Supported runtimes are node, python and java', EXIT.usage)
  }
  return { kind, name: key, version: parts[1] }
}

export function programRoot(site: string) {
  return resolve(dirname(configPath()), 'toolchains', digest(site))
}

export function programDirectory(site: string, kind: ProgramKind, name: string, version: string) {
  return join(programRoot(site), digest(kind + ':' + name + '@' + version))
}

function projectFile(site: string) {
  return join(programRoot(site), 'projects', digest(resolve('.')) + '.json')
}

export async function bindProject(site: string, resources: Pin[], dryRun: boolean) {
  const file = projectFile(site)
  const current = await readOptional(file)
  const programs = resources.filter(p => /^(runtime|tool):/.test(p.coordinate))
  const next = JSON.stringify(Object.fromEntries(programs.map(p => [p.coordinate, p.version])))
  if (next === (current ?? '{}')) return false
  if (!dryRun) await writeAtomic(file, next, current)
  return true
}

async function readSelection(file: string) {
  const raw = await readOptional(file)
  const selected = z.record(z.string().regex(/^(runtime|tool):[a-z][a-z0-9_-]*$/), version).parse(JSON.parse(raw ?? '{}'))
  return { file, raw, selected }
}

export async function selections(site: string) {
  const user = await readSelection(join(programRoot(site), 'selection.json'))
  const project = await readSelection(projectFile(site))
  return { ...user, defaults: user.selected, project: project.selected, selected: { ...user.selected, ...project.selected } }
}

export function validateBin(bin: string) {
  if (typeof bin !== 'string' || bin.split('/').some(part => !part || part === '.' || part === '..' ||
      /[\\:]|[. ]$|\p{Cc}/u.test(part)) || (process.platform === 'win32' && !/\.exe$/i.test(bin))) {
    invalid('Expected a relative executable path inside the portable package')
  }
  return bin
}

async function runnable(path: string) {
  if (!(await lstat(path)).isFile()) invalid('Expected a regular executable file')
  await access(path, constants.X_OK)
}

export async function locateBin(app: string, kind: ProgramKind, name: string, bin?: string) {
  if (bin !== undefined) {
    await runnable(join(app, validateBin(bin)))
    return bin
  }
  const names = name === 'python' && kind === 'runtime' ? ['python3', 'python'] : [name]
  const directories = (await readdir(app, { withFileTypes: true })).filter(entry => entry.isDirectory())
  const root = directories.length === 1 && directories[0]!.name !== 'bin' ? directories[0]!.name + '/' : ''
  for (const prefix of new Set(['bin/', '', root + 'bin/', root])) {
    for (const file of names) {
      const candidate = prefix + file + (process.platform === 'win32' ? '.exe' : '')
      if (await runnable(join(app, candidate)).then(() => true, () => false)) return candidate
    }
  }
  invalid('Cannot find an executable. Specify --bin with a relative path')
}

export async function readProgram(site: string, directory: string) {
  if (!await hasDirectory(directory)) return undefined
  const item = receipt.parse(JSON.parse(await readOptional(join(directory, 'receipt.json')) ?? 'null'))
  const { kind, name, version } = item
  if (item.site !== site || programDirectory(site, kind, name, version) !== directory) invalid('Program receipt mismatch')
  const app = join(directory, 'app')
  const executable = join(app, validateBin(item.bin))
  let status = 'unverified'
  try {
    const extra = (await readdir(directory)).some(file => file !== 'app' && file !== 'receipt.json')
    status = extra || await fingerprint(app) !== item.fingerprint ? 'modified' : 'ok'
    if (status === 'ok') await runnable(executable)
  } catch { status = 'damaged' }
  return { ...item, executable, status, coordinate: kind + ':' + name }
}

export async function listPrograms(site: string, kind?: ProgramKind) {
  const { selected } = await selections(site)
  const root = programRoot(site)
  const entries = await hasDirectory(root) ? await readdir(root) : []
  const items = []
  const remaining = new Map(Object.entries(selected))
  for (const key of entries) {
    if (!sha.safeParse(key).success) continue
    const item = await readProgram(site, join(root, key))
    if (!item || (kind && item.kind !== kind)) continue
    const active = selected[item.coordinate] === item.version
    if (active) remaining.delete(item.coordinate)
    items.push({ ...item, active })
  }
  for (const [coordinate, version] of remaining) {
    if (kind && !coordinate.startsWith(kind + ':')) continue
    const [type, name] = coordinate.split(':')
    items.push({ coordinate, version, kind: type as ProgramKind, name: name!, status: 'missing', active: true, executable: '' })
  }
  return items
}

export async function activePrograms(site: string) {
  const { selected } = await selections(site)
  const programs = []
  for (const [id, version] of Object.entries(selected)) {
    const [kind, name] = id.split(':')
    const item = await readProgram(site, programDirectory(site, kind as ProgramKind, name!, version))
    if (item?.status !== 'ok') invalid('Selected program is missing or changed: ' + id)
    programs.push(item)
  }
  return programs
}
