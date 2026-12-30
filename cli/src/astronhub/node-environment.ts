import { realpath, stat } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { valid } from 'semver'
import { CliError } from '../shared/errors'
import { readOptional } from './local-files'
import { runNative, type Command } from './native-command'
import { detectNvm, type Nvm } from './nvm'

function pathKey(path: string) {
  return process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
}

async function onPath(directories: string[], name: string) {
  const candidates = directories.map(path => join(path, name))
  const matches = await Promise.all(candidates.map(async file => (await stat(file).catch(() => undefined))?.isFile()))
  return candidates.filter((_, i) => matches[i])
}

async function readVersion(command: Command, executable: string, args: string[]) {
  const result = await command(executable, [...args, '--version'], {}, false, 10_000).catch(() => undefined)
  return result?.code === 0 ? valid(result.output) : null
}

// Never return a proxy password, token, URL path or query in diagnostic output.
async function mirrorOrigin() {
  let mirror = process.env.NVM_NODEJS_ORG_MIRROR
  if (process.platform === 'win32') {
    const home = process.env.NVM_HOME
    if (!home || !isAbsolute(home)) return null
    const settings = await readOptional(join(home, 'settings.txt')).catch(() => undefined)
    mirror = /^node_mirror:[ \t]*(.+)$/im.exec(settings ?? '')?.[1]?.trim()
  }
  if (!mirror || mirror === 'none') return null
  try {
    const url = new URL(mirror)
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : null
  } catch { return null }
}

export async function inspectNode(searchPath = process.env.PATH, command: Command = runNative, detect = detectNvm) {
  const windows = process.platform === 'win32'
  const directories = [...new Set((searchPath ?? '').split(delimiter)
    .map(entry => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(entry => isAbsolute(entry) && !entry.startsWith('\\\\')).map(pathKey))]
  const [nodes, npms] = await Promise.all([
    onPath(directories, windows ? 'node.exe' : 'node'),
    onPath(directories, windows ? 'npm.cmd' : 'npm')
  ])
  const issues: string[] = []
  const executable = nodes[0]
  const version = executable ? await readVersion(command, executable, []) : null
  if (!version) issues.push(executable ? 'NODE_NOT_RUNNABLE' : 'NODE_MISSING')
  // Use the JS entry point with the resolved Node. Never pass npm.cmd through a shell.
  const npmCli = windows && npms[0] ? join(dirname(npms[0]), 'node_modules/npm/bin/npm-cli.js') : npms[0]
  const npmVersion = executable && version && npmCli ? await readVersion(command, executable, [npmCli]) : null
  if (!npms.length) issues.push('NPM_MISSING')
  else if (!npmVersion) issues.push('NPM_NOT_RUNNABLE')
  if (executable && npms[0] && dirname(executable) !== dirname(npms[0])) issues.push('NPM_PATH_MISMATCH')
  const targets = await Promise.all(nodes.map(node => realpath(node).then(pathKey, () => node)))
  if (new Set(targets).size > 1) issues.push('MULTIPLE_NODE_PATHS')
  let manager: Nvm | undefined
  let state: Awaited<ReturnType<Nvm['list']>> | undefined
  let blocker: string | undefined
  try {
    manager = await detect()
    if (manager?.scope === 'windows-symlink') {
      const position = directories.indexOf(pathKey(manager.path))
      if (position < 0) blocker = 'NVM_LINK_OFF_PATH'
      else if (executable && directories.indexOf(dirname(executable)) < position) blocker = 'NVM_PATH_SHADOWED'
    }
    if (manager) state = await manager.list()
  } catch (error) {
    blocker = error instanceof CliError && typeof error.details.code === 'string' ? error.details.code : 'NVM_UNAVAILABLE'
  }
  if (blocker) issues.push(blocker)
  const nvm = manager && { scope: manager.scope, path: manager.path, mirrorOrigin: await mirrorOrigin(), ...state }
  const report = { node: { executable: executable ?? null, version, paths: nodes },
    npm: { executable: npms[0] ?? null, version: npmVersion, paths: npms }, nvm: nvm ?? null, issues }
  return { report, manager, state, blocker }
}
