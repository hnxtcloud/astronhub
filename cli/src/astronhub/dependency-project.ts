import { readdir, realpath, lstat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { EXIT } from '../shared/constants'
import { digest, readOptional } from './local-files'
import { fail } from './dependency-registry'

export const selection = z.object({
  name: z.string(), version: z.string(), workspace: z.string(), pm: z.enum(['npm', 'pnpm']),
  save: z.enum(['prod', 'dev']), operation: z.enum(['add', 'update']), scripts: z.enum(['deny', 'allow']),
  registry: z.string().optional()
}).strict()
export type Selection = z.infer<typeof selection>
const manifestSchema = z.object({
  name: z.string().optional(), packageManager: z.string().optional(),
  workspaces: z.union([z.array(z.string()), z.object({ packages: z.array(z.string()) })]).optional(),
  dependencies: z.record(z.string()).optional(), devDependencies: z.record(z.string()).optional(),
  optionalDependencies: z.record(z.string()).optional(), peerDependencies: z.record(z.string()).optional()
}).passthrough()
const locks = ['npm-shrinkwrap.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']
export const sha = (text: string | undefined) => text === undefined ? null : 'sha256:' + digest(text)

function conflict(): never { fail('AMBIGUOUS_WORKSPACE', EXIT.validation) }

export function workspacePath(input: string) {
  if (input === '.') return input
  if (input.length > 512 || input.split('/').some(part => !/^[\p{L}\p{N}_@. -]+$/u.test(part) || part.endsWith('.') || part.endsWith(' ') ||
      /^(node_modules|\.git)$/i.test(part))) conflict()
  return input
}

// Expand only literal directories, * and **. Never traverse links or package-manager stores.
async function expand(root: string, patterns: string[]) {
  const dirs = new Set<string>()
  let visited = 0
  async function visit(dir: string, parts: string[], exclude: boolean): Promise<void> {
    if (++visited > 10000) conflict()
    const [part, ...rest] = parts
    if (!part) {
      if (dir !== '.') exclude ? dirs.delete(dir) : dirs.add(dir)
      return
    }
    if (part === '**') await visit(dir, rest, exclude)
    for (const child of await readdir(join(root, dir), { withFileTypes: true })) {
      if (child.name === 'node_modules' || child.name === '.git') continue
      if (part !== '**' && part !== '*' && part !== child.name) continue
      if (child.isSymbolicLink()) conflict()
      if (child.isDirectory()) await visit(posix.join(dir, child.name), part === '**' ? parts : rest, exclude)
    }
  }
  for (const pattern of patterns) {
    const parts = pattern.replace(/^!/, '').replace(/^\.\//, '').replace(/\/$/, '').split('/')
    for (const part of parts) if (part !== '*' && part !== '**') workspacePath(part)
    await visit('.', parts, pattern.startsWith('!'))
  }
  return [...dirs].sort()
}

async function read(path: string) {
  const text = await readOptional(path)
  // UTF-8 round trips preserve the exact bytes used for plan digests.
  if (text?.includes('\uFFFD')) fail('UNSUPPORTED', EXIT.validation)
  return text
}

function manifest(text: string) {
  try { return manifestSchema.parse(JSON.parse(text)) } catch { return conflict() }
}

async function checkDirectory(path: string) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') conflict()
  })
  if (stat && !stat.isDirectory()) conflict()
}

export async function snapshot(input: Selection) {
  const root = await realpath(process.cwd())
  const workspace = workspacePath(input.workspace)
  const config = await read(join(root, 'pnpm-workspace.yaml'))
  const rootText = await read(join(root, 'package.json'))
  if (!rootText) conflict()
  const rootPkg = manifest(rootText)
  const npmPatterns = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : rootPkg.workspaces?.packages
  let patterns = npmPatterns ?? []
  if (config !== undefined) {
    if (input.pm !== 'pnpm') conflict()
    const parsed = z.object({ packages: z.array(z.string()).optional() }).strict().safeParse(parse(config))
    if (!parsed.success) fail('UNSUPPORTED', EXIT.validation)
    patterns = parsed.data.packages ?? []
  } else if (npmPatterns && input.pm === 'pnpm') conflict()

  const files = new Map<string, string>()
  if (config !== undefined) files.set('pnpm-workspace.yaml', config)
  const workspaces: string[] = []
  const names = new Set<string>()
  const lockPath = input.pm === 'npm' ? 'package-lock.json' : 'pnpm-lock.yaml'
  for (const dir of ['.', ...await expand(root, patterns)]) {
    const path = posix.join(dir, 'package.json')
    const text = dir === '.' ? rootText : await read(join(root, path))
    if (text === undefined) continue
    const pkg = manifest(text)
    if (pkg.name && names.has(pkg.name)) conflict()
    if (pkg.name) names.add(pkg.name)
    if (pkg.packageManager && !pkg.packageManager.startsWith(input.pm + '@')) conflict()
    if (pkg.pnpm || pkg.overrides || pkg.resolutions || pkg.devEngines) fail('UNSUPPORTED', EXIT.validation)
    // Alternate registries, hooks or non-registry dependencies could bypass the plan.
    for (const name of ['.npmrc', '.pnpmfile.cjs', '.pnpmfile.mjs', 'pnpmfile.cjs', '.pnpmfile.js']) {
      const local = await read(join(root, dir, name))
      if (local?.trim()) fail('UNSUPPORTED', EXIT.validation)
    }
    for (const deps of [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies]) {
      if (Object.values(deps ?? {}).some(spec => !/^(?:workspace:)?[\w.*+~^<>=| -]+$/.test(spec))) {
        fail('UNSUPPORTED', EXIT.validation)
      }
    }
    for (const name of locks) {
      const contents = await read(join(root, dir, name))
      if (contents === undefined) continue
      if (dir !== '.' || name !== lockPath) fail('LOCK_CONFLICT', EXIT.validation)
      files.set(name, contents)
    }
    await checkDirectory(join(root, dir, 'node_modules'))
    workspaces.push(dir)
    files.set(path, text)
  }
  if (!workspaces.includes(workspace)) conflict()
  const path = posix.join(workspace, 'package.json')
  const before = files.get(path)!
  const pkg = manifest(before)
  const field = input.save === 'dev' ? 'devDependencies' : 'dependencies'
  const other = input.save === 'dev' ? 'dependencies' : 'devDependencies'
  const previous = Object.hasOwn(pkg[field] ?? {}, input.name) ? pkg[field]![input.name]! : null
  if (Object.hasOwn(pkg[other] ?? {}, input.name) || Object.hasOwn(pkg.optionalDependencies ?? {}, input.name) ||
    (input.operation === 'update') !== (previous !== null)) fail('STALE_PLAN', EXIT.validation)
  pkg[field] = { ...pkg[field], [input.name]: input.version }
  const indent = before.match(/\n([ \t]+)"/)?.[1] ?? '  '
  const eol = before.includes('\r\n') ? '\r\n' : '\n'
  // Preserve the original key order, including fields outside the dependency schema.
  const updated = JSON.parse(before) as Record<string, unknown>
  updated[field] = pkg[field]
  const after = JSON.stringify(updated, null, indent).replace(/\n/g, eol) + (before.endsWith('\n') ? eol : '')
  const revision = sha(JSON.stringify([...files].map(([key, value]) => [key, sha(value)])))!
  return { root, files, revision, workspace, workspaces, path, field, previous, after, lockPath }
}

export type Snapshot = Awaited<ReturnType<typeof snapshot>>
