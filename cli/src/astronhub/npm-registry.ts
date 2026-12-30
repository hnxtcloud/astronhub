import spawn from 'cross-spawn'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { rm } from 'node:fs/promises'
import { lock } from 'proper-lockfile'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { configPath, readConfig, registryUrl, resolveSkillRegistry } from './config'
import { fetchDependencySources } from './dependency-sources'
import { digest, readOptional, writeAtomic } from './local-files'
import { bindResourcePlan } from './resource-plan'
import { packageEnvironment } from './package-process'

interface RegistryOptions { expectPlanSha256?: string; yes?: boolean; dryRun?: boolean; registry?: string }

function invalid(message: string): never { throw new CliError(message, EXIT.validation) }

function safeRegistry(value: string) {
  // npm's INI parser interprets semicolons as comments and expands environment references.
  if (typeof value !== 'string' || !value || /[;\s\p{Cc}]|\$\{/u.test(value)) invalid('Invalid npm registry URL')
  return registryUrl(value)
}

function storedRegistry(value: string) {
  if (typeof value !== 'string') invalid('Invalid stored npm registry')
  const quoted = /^(["'])(.*)\1$/.exec(value)
  return safeRegistry(quoted?.[2] ?? value)
}

function userFile() {
  const path = process.env.npm_config_userconfig || process.env.NPM_CONFIG_USERCONFIG || join(homedir(), '.npmrc')
  if (!isAbsolute(path)) invalid('Use an absolute npm userconfig path')
  return resolve(path)
}

// Only edit the value of the default registry. Leave scope mappings, tokens,
// comments and whitespace intact, and never copy an entire .npmrc into a backup.
function parseUserFile(raw: string) {
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = raw.slice(bom.length)
  const matches = [...body.matchAll(/^([ \t]*registry[ \t]*=[ \t]*)([^\r\n;#]*?)([ \t]*(?:[;#].*)?)(\r?\n|$)/gim)]
  const match = matches[0]
  const value = match?.[2] ?? null
  const ambiguous = matches.length > 1 || /^(?:[ \t]*\[|[ \t]*["']?registry(?:["']|\[\]|[ \t]*$))/im.test(body) ||
    /\r(?!\n)|\uFFFD/.test(body)
  const replace = (url: string | null) => {
    if (!match) return url ? bom + 'registry=' + url + (body.includes('\r\n') ? '\r\n' : '\n') + body : raw
    const start = match.index!
    const line = url === null ? '' : match[1]! + url + match[3] + match[4]
    return bom + body.slice(0, start) + line + body.slice(start + match[0].length)
  }
  return { value, ambiguous, replace }
}

// Ask npm for the effective configuration so project, environment, and global
// overrides use npm's own precedence. Never forward the unfiltered output.
async function effectiveConfig() {
  const { env } = await packageEnvironment()
  const config = await new Promise<string>((done, reject) => {
    const child = spawn('npm', ['config', 'list', '--json', '--logs-max=0', '--no-update-notifier'], {
      env, timeout: 10000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    })
    let text = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', chunk => { if (text.length < 1024 * 1024) text += chunk })
    child.once('error', reject)
    child.once('close', code => code === 0 ? done(text) : reject(new Error()))
  })
  const parsed = JSON.parse(config) as Record<string, unknown>
  if (typeof parsed.registry !== 'string') throw new Error()
  return {
    registry: safeRegistry(parsed.registry),
    scopedRegistryCount: Object.keys(parsed).filter(key => /^@[^:]+:registry$/.test(key)).length
  }
}

async function probe(registry: string) {
  try {
    const response = await fetch(new URL('-/ping', registry), { redirect: 'manual', signal: AbortSignal.timeout(5000) })
    await response.body?.cancel()
    return { status: response.ok ? 'reachable' : [401, 403].includes(response.status) ? 'auth-required' : 'http-error',
      httpStatus: response.status }
  } catch { return { status: 'unreachable' } }
}

function readBackup(raw: string | undefined) {
  if (!raw) return
  try {
    const { original, applied } = JSON.parse(raw) as { original: string | null; applied: string }
    if (original !== null) storedRegistry(original)
    safeRegistry(applied)
    return { original, applied }
  } catch { invalid('Invalid npm registry backup') }
}

async function registry(action: string, args: string[], options: RegistryOptions) {
  const path = userFile()
  const backupPath = join(dirname(configPath()), 'npm-registry', digest(path) + '.json')
  const write = !options.dryRun && action !== 'get' && action !== 'doctor'
  if (write && options.yes !== true) throw new CliError('Preview with --dry-run and confirm with --yes', EXIT.usage)
  let target: string | null = null
  if (action === 'set') target = safeRegistry(args[1]!)
  if (action === 'sync') {
    const site = resolveSkillRegistry(await readConfig(), options.registry)
    const sources = await fetchDependencySources(site)
    if (!sources.npmRegistry) invalid('xthub has no default npm registry configured')
    target = safeRegistry(sources.npmRegistry)
  }

  const release = write ? await lock(path, { realpath: false, retries: { retries: 5, minTimeout: 25 } }) : undefined
  try {
    const raw = await readOptional(path)
    const current = parseUserFile(raw ?? '')
    const saved = await readOptional(backupPath)
    const backup = readBackup(saved)
    const canRestore = backup !== undefined && backup.applied === current.value && !current.ambiguous
    if (action === 'get' || action === 'doctor') {
      const effective = await effectiveConfig().catch(() => invalid('Cannot read npm configuration. Check npm on PATH and registry URL'))
      const userRegistry = current.value === null ? null : storedRegistry(current.value)
      const ping = action === 'doctor' ? await probe(effective.registry) : undefined
      return { ok: !ping || ping.status === 'reachable', path, userRegistry, ...effective, canRestore, ping,
        ambiguous: current.ambiguous, overridden: userRegistry !== null && userRegistry !== effective.registry }
    }
    if (current.ambiguous) invalid('Ambiguous npm configuration. Check duplicate registry keys, sections or encoding')
    const previous = current.value
    if (previous !== null) storedRegistry(previous)
    if (action === 'restore') {
      if (!canRestore) invalid('No matching registry backup. Check for manual changes')
      target = backup.original
    }
    const binding = bindResourcePlan({ site: 'local', coordinate: 'npm:registry', path, host: process.platform, scope: 'user' },
      { previous, backup }, { action, target }, options.expectPlanSha256)
    const text = current.replace(target)
    const wouldChange = text !== (raw ?? '')
    if (write && wouldChange) {
      const record = JSON.stringify({ original: canRestore ? backup.original : previous, applied: target })
      if (action !== 'restore') await writeAtomic(backupPath, record, saved)
      try {
        await writeAtomic(path, text, raw, { preservePermissions: raw !== undefined })
      } catch (error) {
        if (action !== 'restore') {
          if (saved !== undefined) await writeAtomic(backupPath, saved, record)
          else if (await readOptional(backupPath) === record) await rm(backupPath, { force: true })
        }
        throw error
      }
      if (action === 'restore') await rm(backupPath, { force: true })
    }
    return { ok: true, ...binding, path, previous: previous === null ? null : storedRegistry(previous),
      target: target === null ? null : storedRegistry(target), wouldChange, changed: write && wouldChange, dryRun: Boolean(options.dryRun) }
  } finally { await release?.() }
}

export async function npmRegistryCommand(group: string, args: string[], options: RegistryOptions) {
  const action = group === 'doctor' && !args.length ? 'doctor' : group === 'registry' && args[0] !== 'doctor' ? args[0] : undefined
  if (!action || !['get', 'set', 'sync', 'restore', 'doctor'].includes(action) ||
    args.length !== (action === 'set' ? 2 : action === 'doctor' ? 0 : 1) || (options.registry && action !== 'sync')) {
    throw new CliError('Use npm registry get|set <url>|sync [--registry <site>]|restore or npm doctor', EXIT.usage)
  }
  try { return await registry(action, args, options) } catch (error) {
    if (error instanceof CliError) throw error
    throw new CliError('Cannot access npm user configuration or registry backup', EXIT.filesystem)
  }
}
