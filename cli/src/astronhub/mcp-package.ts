import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { satisfies } from 'semver'
import { openPromise } from 'yauzl'
import { z } from 'zod'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import type { Catalog, Resource } from './catalog'
import { configPath } from './config'
import { digest } from './local-files'
import { runManager } from './package-process'
import { resourceRevision } from './resource-plan'
import { savePackage, unpackSoftware } from './software-archive'
import { fingerprint, hasDirectory } from './software-store'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const maxUpload = 100 * 1024 ** 2
export const installation = z.object({ release: hash, fingerprint: hash })
type Installation = z.infer<typeof installation>

const manifest = z.object({
  kind: z.enum(['NPM', 'NATIVE', 'WHEEL', 'NODE_ZIP']),
  entrypoint: z.string().min(1),
  supportedPlatforms: z.array(z.string()).nullish(),
  missingDependencies: z.array(z.string()).nullish(),
  files: z.array(z.object({
    fileName: z.string().regex(/^[@a-zA-Z0-9_][@\w.+!-]{0,237}$/), name: z.string().nullish(), version: z.string().nullish(),
    sha256: hash, size: z.number().int().positive().max(maxUpload),
    os: z.string().nullish(), cpu: z.string().nullish()
  })).min(1).max(64)
})
type Archive = z.infer<typeof manifest>['files'][number]

function invalid(message: string): never { throw new CliError(message, EXIT.validation) }

function safePath(value: string) {
  if (value.split('/').some(part => !part || /[\\:*?"<>|]|[. ]$|\p{Cc}/u.test(part) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) invalid('Invalid MCP package path')
  return value
}

// Derive the path from the receipt identity and immutable package metadata, never from server paths.
function directory(receipt: string, release: string) {
  return join(dirname(configPath()), 'mcp-packages', digest(receipt + '\n' + release))
}

export async function packageStatus(receipt: string, item?: Installation) {
  if (!item) return undefined
  const path = directory(receipt, item.release)
  if (!await hasDirectory(path)) return 'missing'
  return await fingerprint(path) === item.fingerprint ? 'installed' : 'modified'
}

const python = process.platform === 'win32' ? 'python' : 'python3'
// Resolve the advertised console script at service startup. pip launchers may embed a staging path.
const wheelLauncher = [
  'import sys,importlib.metadata as m',
  'sys.path.insert(0,sys.argv.pop(1))',
  'pkg=sys.argv.pop(1)',
  'sys.argv[0]=sys.argv.pop(1)',
  "sys.exit(next(e for e in m.distribution(pkg).entry_points if e.group=='console_scripts' and e.name==sys.argv[0]).load()())"
].join(';')

export function packagePlan(input: unknown, receipt: string, revision: number) {
  const parsed = manifest.safeParse(input)
  if (!parsed.success) invalid('Invalid MCP package metadata')
  const { files, kind, entrypoint, supportedPlatforms, missingDependencies } = parsed.data
  const platform = process.platform + '-' + process.arch
  const selected = files.filter(file => (!file.os || file.os === process.platform) && (!file.cpu || file.cpu === process.arch))
  if (missingDependencies?.length) invalid('Missing MCP dependencies: ' + missingDependencies.join(', '))
  if ((supportedPlatforms?.length && !supportedPlatforms.includes(platform)) || selected[0] !== files[0]) {
    invalid('No MCP package for ' + platform + '. Upload a matching platform package')
  }
  if (files.reduce((total, file) => total + file.size, 0) > maxUpload) invalid('MCP package exceeds size limit')
  safePath(entrypoint)
  const main = selected[0]!
  const release = resourceRevision({ revision, kind, entrypoint, selected })
  const path = directory(receipt, release)
  if (kind === 'NPM') {
    const names = new Set<string>()
    for (const file of selected) {
      if (!file.name || !file.version || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(file.name) ||
        names.has(file.name.toLowerCase()) || !/\.(?:tar|tar\.gz|tgz)$/i.test(file.fileName)) invalid('Invalid or duplicate npm dependency')
      names.add(safePath(file.name).toLowerCase())
    }
  } else if (kind === 'NODE_ZIP') {
    if (selected.length !== 1 || files.length !== 1 || !/\.zip$/i.test(main.fileName) || !/\.[cm]?js$/.test(entrypoint)) {
      invalid('Expected a single Node.js ZIP with a script entrypoint')
    }
  } else if (kind === 'WHEEL') {
    if (!main.name || !/^[\w.-]+$/.test(entrypoint) || selected.some(file => !/^[\w.+!-]+\.whl$/i.test(file.fileName))) {
      invalid('Invalid MCP wheel or console entry')
    }
  } else if (selected.length !== 1 || (!/\.zip$/i.test(main.fileName) &&
    (main.fileName !== entrypoint || !/^[^/]+\.exe$/i.test(entrypoint) || process.platform !== 'win32'))) {
    invalid('Expected one native MCP ZIP or a matching Windows executable')
  }
  const launcher = kind === 'NPM' ? { command: 'node', args: [join(path, 'package', entrypoint)] }
    : kind === 'NODE_ZIP' ? { command: 'node', args: [join(path, entrypoint)] }
    : kind === 'WHEEL' ? { command: python, args: ['-I', '-B', '-S', '-c', wheelLauncher, path, main.name!, entrypoint] }
      : { command: join(path, entrypoint), args: [] as string[] }
  // Portable <name>-mcp bundles can locate private data via <NAME>_CONFIG_DIR.
  // The identity includes the registry, coordinate and host config, but never the revision.
  const prefix = kind === 'NODE_ZIP' && /(?:^|\/)([a-z][a-z0-9_-]{0,47})-mcp\.[cm]?js$/.exec(entrypoint)?.[1]
  const config = prefix ? {
    variable: prefix.toUpperCase().replaceAll('-', '_') + '_CONFIG_DIR',
    directory: join(dirname(configPath()), 'mcp-data', prefix + '-' + digest(receipt).slice(0, 24))
  } : undefined
  return { kind, path, release, selected, entrypoint, revision, launcher, config }
}

type Plan = ReturnType<typeof packagePlan>

async function unpackNpm(file: Archive, archive: string, folder: string, packages: Archive[], budget: { remaining: number }) {
  await unpackSoftware(archive, folder, /\.tar$/i.test(file.fileName) ? 'TAR' : 'TAR_GZ', budget)
  if ((await readdir(folder)).join() !== 'package') invalid('Invalid npm archive root')
  const root = join(folder, 'package')
  const descriptor = join(root, 'package.json')
  if ((await lstat(descriptor)).size > 1024 ** 2) invalid('Oversized package.json')
  const parsed = z.object({
    name: z.string(), version: z.string(), dependencies: z.record(z.string()).optional(),
    optionalDependencies: z.record(z.string()).optional()
  }).parse(JSON.parse(await readFile(descriptor, 'utf8')))
  if (parsed.name !== file.name || parsed.version !== file.version) invalid('MCP npm package identity mismatch')
  for (const [name, range] of Object.entries({ ...parsed.dependencies, ...parsed.optionalDependencies })) {
    const supplied = packages.find(p => p.name === name)
    if (!supplied && Object.hasOwn(parsed.optionalDependencies ?? {}, name)) continue
    if (!supplied?.version || !satisfies(supplied.version, range)) invalid('Missing or incompatible MCP dependency: ' + name + '@' + range)
  }
  if (file !== packages[0]) {
    const destination = join(dirname(folder), 'app', 'node_modules', file.name!)
    await mkdir(dirname(destination), { recursive: true })
    await rename(root, destination)
  }
}

// --no-index alone does not block direct URL requirements. Refuse those before invoking pip.
async function checkWheel(archive: string, budget: { remaining: number }) {
  const zip = await openPromise(archive, { strictFileNames: true, validateEntrySizes: true })
  try {
    let found = false
    for await (const entry of zip.eachEntry()) {
      budget.remaining -= entry.uncompressedSize
      if (budget.remaining < 0) invalid('Oversized MCP wheel')
      if (!/\.dist-info\/METADATA$/i.test(entry.fileName)) continue
      if (found || entry.uncompressedSize > 1024 ** 2) invalid('Invalid wheel metadata')
      found = true
      const chunks: Buffer[] = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk)
      const headers = Buffer.concat(chunks).toString('utf8').replace(/\r\n?/g, '\n').split('\n\n')[0]!.replace(/\n[ \t]+/g, ' ')
      if (/^Requires-Dist:[^\r\n]*(?:@|:\/\/)/im.test(headers)) invalid('Remote wheel dependencies are not supported')
    }
    if (!found) invalid('Missing wheel metadata')
  } finally { zip.close() }
}

async function prepare(catalog: Catalog, ref: Resource, plan: Plan, stage: string) {
  const { kind, selected, entrypoint, revision } = plan
  const app = join(stage, 'app')
  const downloads = join(stage, 'downloads')
  const budget = { remaining: 512 * 1024 ** 2 }
  await mkdir(downloads)
  for (const [index, file] of selected.entries()) {
    const archive = join(downloads, kind === 'WHEEL' ? file.fileName : String(index))
    const url = 'mcp-servers/' + ref.namespace + '/' + ref.slug + '/packages/' + revision + '/' + file.sha256
    await savePackage(await catalog.request(url, 'GET', true), archive, { sha256: file.sha256, byteSize: file.size })
    if (kind === 'WHEEL') await checkWheel(archive, budget)
    else if (kind === 'NPM') await unpackNpm(file, archive, index ? join(stage, 'dep-' + index) : app, selected, budget)
    else if (/\.zip$/i.test(file.fileName)) await unpackSoftware(archive, app, 'ZIP', budget)
    else {
      await mkdir(app)
      await rename(archive, join(app, entrypoint))
    }
  }
  if (kind === 'WHEEL') {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|SystemRoot|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA)$/i.test(key)))
    env.PIP_CONFIG_FILE = process.platform === 'win32' ? 'nul' : '/dev/null'
    await runManager(python, ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check', 'install',
      '--no-index', '--no-cache-dir', '--no-compile', '--ignore-installed', '--only-binary=:all:',
      '--target', app, '--find-links', downloads, join(downloads, selected[0]!.fileName)],
    { nonInteractive: true, quiet: true }, env, stage)
  } else {
    const entry = join(app, kind === 'NPM' ? 'package' : '', entrypoint)
    if (!(await lstat(entry)).isFile()) invalid('Missing MCP package entrypoint')
    if (kind === 'NATIVE') await chmod(entry, 0o755)
  }
  return app
}

// Only initialize an empty template. Never import environment values supplied by the archive.
async function initializeConfig(config: NonNullable<Plan['config']>) {
  await mkdir(join(config.directory, 'input'), { recursive: true, mode: 0o700 })
  const template = config.variable === 'OCR_CONFIG_DIR' ? 'OCR_API_KEY=\n' : ''
  try {
    await writeFile(join(config.directory, '.env'), template, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

export async function applyPackage(catalog: Catalog, ref: Resource, receipt: string, previous: Installation | undefined,
  plan: Plan | undefined, commit: (installed?: Installation) => Promise<void>) {
  const status = await packageStatus(receipt, previous)
  if (status === 'modified') invalid('Managed MCP package has local changes')
  if (!plan || (status === 'installed' && previous?.release === plan.release)) {
    await commit(plan ? previous : undefined)
  } else {
    if (await hasDirectory(plan.path)) invalid('Unmanaged MCP installation directory')
    const root = dirname(plan.path)
    await mkdir(root, { recursive: true, mode: 0o700 })
    const stage = await mkdtemp(join(root, '.tmp-'))
    try {
      const app = await prepare(catalog, ref, plan, stage)
      if (plan.config) await initializeConfig(plan.config)
      const installed = { release: plan.release, fingerprint: await fingerprint(app) }
      await rename(app, plan.path)
      try { await commit(installed) }
      catch (error) {
        await rename(plan.path, app)
        throw error
      }
    } finally { await rm(stage, { recursive: true, force: true }) }
  }
  if (previous && status === 'installed' && previous.release !== plan?.release && await packageStatus(receipt, previous) === 'installed') {
    await rm(directory(receipt, previous.release), { recursive: true })
  }
}
