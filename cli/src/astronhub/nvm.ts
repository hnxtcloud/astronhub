import { createReadStream } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { maxSatisfying, rcompare, valid } from 'semver'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { registryUrl } from './config'
import { readOptional } from './local-files'
import { checked, runNative, type Command } from './native-command'
import { bindResourcePlan } from './resource-plan'
import { elevateNvm } from './windows-elevation'

export interface NvmOptions { expectPlanSha256?: string; dryRun?: boolean; yes?: boolean; json?: boolean; elevate?: boolean; nonInteractive?: boolean }

interface State {
  versions: string[]
  currentVersion: string | null
  defaultVersion?: string | null
}

export interface Nvm {
  scope: 'windows-symlink' | 'new-shells'
  path: string
  list(): Promise<State>
  install(version: string): Promise<unknown>
  use(version: string, elevate?: boolean): Promise<unknown>
}

function invalid(message: string, next: string): never {
  throw new CliError(message, EXIT.validation, { next })
}

async function isFile(file: string) {
  try { return (await stat(file)).isFile() } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return false
  }
}

export function windowsNvm(home: string, symlink: string, command: Command = runNative): Nvm {
  const run = (...args: string[]) => checked(command, join(home, 'nvm.exe'), args, { NVM_HOME: home, NVM_SYMLINK: symlink })
  return {
    scope: 'windows-symlink', path: symlink,
    async list() {
      const output = await run('list')
      const versions: string[] = []
      let currentVersion: string | null = null
      for (const line of output.split(/\r?\n/)) {
        const match = /^\s*(\*)?\s*v?(\d+\.\d+\.\d+)(?:\s+\(.*\))?\s*$/.exec(line)
        if (!match || !valid(match[2])) continue
        versions.push(match[2]!)
        if (match[1]) currentVersion = match[2]!
      }
      // Some nvm-windows errors return exit code zero. Never treat them as an empty installation.
      if (!versions.length && !/no installations recognized/i.test(output)) {
        invalid('Cannot read installed versions from nvm-windows', 'Check nvm list and NVM_HOME')
      }
      return { versions: versions.sort(rcompare), currentVersion }
    },
    install: version => run('install', version),
    use: (version, elevate) => elevate ? elevateNvm(home, symlink, version, command) : run('use', version)
  }
}

export function unixNvm(dir: string, bin: string | undefined, command: Command = runNative): Nvm {
  const root = join(dir, 'versions', 'node')
  const mirror = process.env.NVM_NODEJS_ORG_MIRROR
  // nvm-sh is a shell function. Load only nvm.sh, never a project script, .nvmrc or shell startup file.
  const run = (script: string, version: string) => checked(command, '/bin/bash', [
    '--noprofile', '--norc', '-c', '. "$NVM_DIR/nvm.sh" --no-use && ' + script, 'nvm', version
  ], { NVM_DIR: dir, ...(mirror ? { NVM_NODEJS_ORG_MIRROR: mirror } : {}) })
  return {
    scope: 'new-shells', path: join(dir, 'alias', 'default'),
    async list() {
      const names = await readdir(root).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return []
      })
      const versions: string[] = []
      for (const name of names) {
        if (/^v\d+\.\d+\.\d+$/.test(name) && valid(name) && await isFile(join(root, name, 'bin', 'node'))) {
          versions.push(name.slice(1))
        }
      }
      const current = bin && basename(dirname(bin)).replace(/^v/, '')
      const alias = await readOptional(join(dir, 'alias', 'default'))
      return { versions: versions.sort(rcompare), currentVersion: current && versions.includes(current) ? current : null,
        defaultVersion: alias?.trim().replace(/^v(?=\d)/, '') || null }
    },
    install: version => run('nvm install "$1"', version),
    use: version => run('nvm use --silent "$1" && [ "$(node --version)" = "v$1" ] && nvm alias default "$1"', version)
  }
}

// Older nvm-windows binaries open a blocking dialog even for 'list' when stdout is piped.
export async function checkWindowsNvm(file: string, link: string) {
  const entry = await lstat(link).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (entry && !entry.isSymbolicLink()) {
    throw new CliError('A physical directory or file occupies NVM_SYMLINK', EXIT.validation, {
      code: 'NVM_LINK_OCCUPIED', next: 'Check the existing Node.js installation before changing the nvm link'
    })
  }
  const marker = 'NVM for Windows should be run from a terminal such as CMD or PowerShell.'
  let tail = ''
  for await (const chunk of createReadStream(file, { encoding: 'latin1' })) {
    const data = tail + chunk
    if (data.includes(marker)) throw new CliError('This version of nvm-windows requires a terminal', EXIT.validation, {
      code: 'NVM_TERMINAL_ONLY', next: 'Upgrade nvm-windows or use nvm in a terminal'
    })
    tail = data.slice(1 - marker.length)
  }
}

export async function detectNvm(): Promise<Nvm | undefined> {
  const { NVM_HOME, NVM_SYMLINK, NVM_DIR, NVM_BIN, XDG_CONFIG_HOME } = process.env
  if (process.platform === 'win32') {
    if (!NVM_HOME && !NVM_SYMLINK) {
      for (const path of (process.env.PATH ?? '').split(';')) {
        if (isAbsolute(path) && await isFile(join(path, 'nvm.exe'))) {
          invalid('Found nvm.exe without nvm-windows settings', 'Check NVM_HOME and NVM_SYMLINK and reopen the terminal')
        }
      }
      return undefined
    }
    if (!NVM_HOME || !NVM_SYMLINK || !isAbsolute(NVM_HOME) || !isAbsolute(NVM_SYMLINK) ||
        NVM_SYMLINK.includes(';') || !await isFile(join(NVM_HOME, 'nvm.exe'))) {
      invalid('Incomplete nvm-windows installation', 'Check NVM_HOME and NVM_SYMLINK and reopen the terminal')
    }
    await checkWindowsNvm(join(NVM_HOME, 'nvm.exe'), NVM_SYMLINK)
    return windowsNvm(NVM_HOME, NVM_SYMLINK)
  }
  const dirs = NVM_DIR ? [NVM_DIR] : [XDG_CONFIG_HOME && join(XDG_CONFIG_HOME, 'nvm'), join(homedir(), '.nvm')]
  for (const dir of dirs) {
    if (dir && isAbsolute(dir) && await isFile(join(dir, 'nvm.sh'))) return unixNvm(dir, NVM_BIN)
  }
  if (NVM_DIR || NVM_BIN) invalid('Cannot find nvm.sh', 'Check NVM_DIR and reopen the terminal')
  return undefined
}

export function nodeVersion(input: string | undefined) {
  const version = input?.toString().replace(/^v/, '')
  if (!version || !/^[1-9]\d{0,2}(?:\.\d+\.\d+)?$/.test(version) || (version.includes('.') && !valid(version))) {
    throw new CliError('Specify a Node.js major or exact version, e.g. xthub nvm use 24', EXIT.usage)
  }
  return version
}

export async function useNvm(nvm: Nvm, input: string, options: NvmOptions, source: 'catalog' | 'nvm', snapshot?: State) {
  const requested = nodeVersion(input)
  if (options.elevate && (options.elevate !== true || nvm.scope !== 'windows-symlink' || options.nonInteractive)) {
    throw new CliError('--elevate requires an interactive Windows desktop', EXIT.usage)
  }
  const state = snapshot ?? await nvm.list()
  const installed = maxSatisfying(state.versions, requested)
  const target = installed ?? requested
  const selected = (s: State) => nvm.scope === 'new-shells' ? s.defaultVersion : s.currentVersion
  const binding = source === 'catalog' ? {} : bindResourcePlan(
    { site: 'local', coordinate: 'runtime:node', path: nvm.path, host: 'nvm', scope: nvm.scope },
    state, { requested, target, elevate: Boolean(options.elevate) }, options.expectPlanSha256)
  const plan = { ok: true, ...binding, installer: 'nvm', operation: 'use', scope: nvm.scope, currentVersion: state.currentVersion,
    defaultVersion: state.defaultVersion, version: target, requiresInstall: !installed, dryRun: Boolean(options.dryRun),
    requiresConfirmation: !installed || selected(state) !== target, changed: false,
    ...(options.elevate ? { elevate: selected(state) !== target } : {}) }
  const next = `xthub nvm use ${target} --yes${options.elevate ? ' --elevate' : ''}`
  const result = (version: string, changed: boolean) => ({ ...plan, version, changed,
    ...(nvm.scope === 'new-shells' && state.currentVersion !== version ? { next: `nvm use ${version}` } : {}) })
  if (options.dryRun) return { ...plan, ...(plan.requiresConfirmation ? { next } : {}) }
  if (!plan.requiresConfirmation) return result(target, false)
  // Authorizing a catalog package does not authorize downloading different bytes from nvm's mirror.
  if (!installed && source === 'catalog') {
    invalid(`Node.js ${requested} is not installed in nvm. Confirm installation from the nvm mirror separately.`, next)
  }
  if (options.yes !== true) {
    const change = nvm.scope === 'new-shells' ? 'change the nvm default for new shells' : 'switch the nvm-windows symlink'
    const install = installed ? '' : 'install Node.js from the nvm mirror and '
    throw new CliError(`Use --yes to ${install}${change}`, EXIT.usage, { ...plan, next })
  }
  let version = installed
  if (!version) {
    await nvm.install(requested)
    version = maxSatisfying((await nvm.list()).versions, requested)
    if (!version) invalid('nvm did not install the requested Node.js version', 'Check the nvm mirror and run nvm list')
  }
  // Never elevate a mirror download. Resolve major versions to an installed patch before prompting.
  await nvm.use(version, options.elevate)
  if (selected(await nvm.list()) !== version) {
    invalid('Cannot verify the nvm switch', `Check nvm list and run nvm use ${version}`)
  }
  return result(version, true)
}

// Use nvm's supported command to persist a Node distribution mirror. npm
// package registries and xthub software coordinates are separate settings.
export async function configureNodeMirror(home: string, symlink: string, input: string, options: NvmOptions, command = runNative) {
  if (options.elevate || /[\s\p{Cc}]/u.test(input)) throw new CliError('Use a plain nvm mirror URL without elevation', EXIT.usage)
  const mirror = registryUrl(input)
  const path = join(home, 'settings.txt')
  const configured = async () => {
    const raw = await readOptional(path)
    if (!raw) throw new CliError('Cannot read nvm-windows settings', EXIT.validation)
    const entries = [...raw.matchAll(/^[ \t]*node_mirror:[ \t]*(.*)$/gim)]
    if (entries.length > 1) throw new CliError('Duplicate node_mirror entries', EXIT.validation)
    const value = entries[0]?.[1]?.trim()
    return value && value !== 'none' ? registryUrl(value) : null
  }
  const previous = await configured()
  const plan = { ok: true, operation: 'mirror', previous, mirror, dryRun: Boolean(options.dryRun),
    ...bindResourcePlan({ site: 'local', coordinate: 'nvm:mirror', path, host: 'nvm', scope: 'windows-symlink' },
      previous, { mirror }, options.expectPlanSha256) }
  if (options.dryRun || previous === mirror) return { ...plan, changed: false }
  if (options.yes !== true) throw new CliError('Confirm changing the Node.js distribution mirror with --yes', EXIT.usage)
  await checked(command, join(home, 'nvm.exe'), ['node_mirror', mirror], { NVM_HOME: home, NVM_SYMLINK: symlink })
  if (await configured() !== mirror) throw new CliError('Could not verify the nvm download mirror', EXIT.validation)
  return { ...plan, changed: true }
}

export async function nvmCommand(action: string, version: string | undefined, options: NvmOptions) {
  if (action === 'mirror') {
    if (!version || process.platform !== 'win32') throw new CliError('Use xthub nvm mirror <url> on Windows', EXIT.usage)
    const manager = await detectNvm()
    if (!manager || !process.env.NVM_HOME) throw new CliError('No existing nvm-windows installation', EXIT.validation)
    return configureNodeMirror(process.env.NVM_HOME, manager.path, version, options)
  }
  if (action !== 'use' && (action !== 'list' || version || options.elevate)) throw new CliError('Use xthub nvm list or xthub nvm use <version>', EXIT.usage)
  const requested = action === 'use' ? nodeVersion(version) : undefined
  const nvm = await detectNvm()
  if (!nvm) invalid('No existing nvm installation found', 'Check nvm-windows or NVM_DIR before switching Node.js')
  if (!requested) return { ok: true, scope: nvm.scope, ...await nvm.list() }
  return useNvm(nvm, requested, options, 'nvm')
}
