import spawn from 'cross-spawn'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { digest, readOptional } from './local-files'

export const pluginHostSchema = z.enum(['codex', 'claude-code', 'pi'])
export type PluginHost = z.infer<typeof pluginHostSchema>
export type HostPlugin = { host: PluginHost; market: string; name: string; nativeVersion: string; directory: string }

export function pluginHost(value: unknown): PluginHost {
  const result = pluginHostSchema.safeParse(value)
  if (!result.success) throw new CliError('Select one --agent codex, claude-code or pi', EXIT.usage)
  return result.data
}

/** Snapshot registration files without including host settings in CLI output. */
export async function pluginRegistration(host: PluginHost) {
  const [home, ...files] = host === 'pi'
    ? [process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'), 'settings.json'] as const
    : host === 'codex'
      ? [process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'] as const
      : [process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
          'settings.json', 'plugins/known_marketplaces.json', 'plugins/installed_plugins.json'] as const
  const revisions = await Promise.all(files.map(async file => {
    const raw = await readOptional(join(home, file), 'latin1')
    return raw === undefined ? null : digest(raw)
  }))
  return { home: resolve(home), revisions }
}

// Supply individual arguments to a known host. Never execute recipe text or
// PowerShell commands from a catalog response.
export async function runHost(host: PluginHost, args: string[], cwd: string): Promise<string> {
  const program = host === 'claude-code' ? 'claude' : host
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(ASTRONHUB_|SKILLHUB_|OPENAI_API_KEY|ANTHROPIC_API_KEY|NPM_TOKEN)/i.test(key)) delete env[key]
  }
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  env.PI_SKIP_VERSION_CHECK = '1'
  env.npm_config_offline = 'true'
  return new Promise((resolveRun, reject) => {
    const child = spawn(program, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => { if (output.length < 8 * 1024 * 1024) output += chunk })
    child.on('error', () => reject(new CliError(`Cannot start ${program}. Check PATH`, EXIT.usage)))
    child.on('close', code => {
      if (code !== 0) reject(new CliError(`${program} ${args.slice(0, 2).join(' ')} failed`, EXIT.generic, { host, code }))
      else resolveRun(output.trim())
    })
  })
}

const marketplace = z.object({ name: z.string(), root: z.string().optional(), path: z.string().optional() })
const installed = z.object({ id: z.string().optional(), pluginId: z.string().optional(), version: z.string().optional(),
  enabled: z.boolean().optional(), scope: z.string().optional() })

async function markets(host: PluginHost, cwd: string) {
  const json = JSON.parse(await runHost(host, ['plugin', 'marketplace', 'list', '--json'], cwd))
  return z.array(marketplace).parse(host === 'codex' ? json.marketplaces : json)
}

async function piInstalled(directory: string) {
  const home = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent')
  const text = await readFile(join(home, 'settings.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '{}'
    throw error
  })
  const settings = z.object({ packages: z.array(z.union([z.string(), z.object({ source: z.string() })])).optional() }).parse(JSON.parse(text))
  const target = await realpath(join(directory, 'plugin', 'package'))
  for (const entry of settings.packages ?? []) {
    const source = typeof entry === 'string' ? entry : entry.source
    if (/^(npm:|git:|https?:)/.test(source)) continue
    const path = source.startsWith('~/') ? join(homedir(), source.slice(2)) : resolve(home, source)
    if (await realpath(path).catch(() => null) === target) return true
  }
  return false
}

async function ownsMarket(plugin: HostPlugin) {
  const found = (await markets(plugin.host, dirname(plugin.directory))).filter(m => m.name === plugin.market)
  if (found.length === 0) return false
  const path = found[0]?.root || found[0]?.path
  if (found.length !== 1 || !path || await realpath(path) !== await realpath(plugin.directory)) {
    throw new CliError('A different marketplace uses the managed name', EXIT.validation)
  }
  return true
}

export async function hostStatus(plugin: HostPlugin) {
  const { host, name, market, directory, nativeVersion } = plugin
  if (host === 'pi') return await piInstalled(directory) ? 'ok' : 'missing'
  if (!await ownsMarket(plugin)) return 'missing'
  const output = await runHost(host, ['plugin', 'list', '--json', ...(host === 'codex' ? ['--marketplace', market] : [])], dirname(directory))
  const json = JSON.parse(output)
  const entries = z.array(installed).parse(host === 'codex' ? json.installed : json)
  const match = entries.find(i => (i.pluginId ?? i.id) === name + '@' + market && (!i.scope || i.scope === 'user'))
  if (!match) return 'uninstalled'
  if (match.version !== nativeVersion) return 'changed'
  return match.enabled === false ? 'disabled' : 'ok'
}

export async function registerPlugin(plugin: HostPlugin) {
  const { directory, host, name, market } = plugin
  const cwd = dirname(directory)
  if (host === 'pi') {
    await runHost(host, ['install', join(directory, 'plugin', 'package')], cwd)
  } else {
    if (!await ownsMarket(plugin)) await runHost(host, ['plugin', 'marketplace', 'add', directory], cwd)
    await runHost(host, ['plugin', host === 'codex' ? 'add' : 'install', name + '@' + market], cwd)
  }
  if (await hostStatus(plugin) !== 'ok') throw new CliError('Host did not confirm the installed plugin', EXIT.validation)
}

export async function unregisterPlugin(plugin: HostPlugin) {
  const status = await hostStatus(plugin)
  if (status === 'missing') return
  if (status === 'changed') throw new CliError('Host plugin version differs from the receipt', EXIT.validation)
  const { directory, host, name, market } = plugin
  const cwd = dirname(directory)
  if (host === 'pi') {
    await runHost(host, ['remove', join(directory, 'plugin', 'package')], cwd)
  } else {
    if (status !== 'uninstalled') await runHost(host, ['plugin', host === 'codex' ? 'remove' : 'uninstall',
      name + '@' + market, ...(host === 'claude-code' ? ['--keep-data'] : [])], cwd)
    await runHost(host, ['plugin', 'marketplace', 'remove', market], cwd)
  }
  if (await hostStatus(plugin) !== 'missing') throw new CliError('Host did not confirm plugin removal', EXIT.validation)
}

export async function prepareMarket(plugin: HostPlugin) {
  const { directory, host, name, market, nativeVersion } = plugin
  const manifest = host === 'pi' ? 'package/package.json' : host === 'codex' ? '.codex-plugin/plugin.json' : '.claude-plugin/plugin.json'
  const value = JSON.parse(await readFile(join(directory, 'plugin', manifest), 'utf8'))
  if (value.name !== name || value.version !== nativeVersion) throw new CliError('Plugin manifest identity mismatch', EXIT.validation)
  if (host === 'pi') return
  const path = join(directory, host === 'codex' ? '.agents/plugins' : '.claude-plugin', 'marketplace.json')
  const data = host === 'codex'
    ? { name: market, interface: { displayName: name }, plugins: [{ name, source: { source: 'local', path: './plugin' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }] }
    : { name: market, owner: { name: 'AstronHub' }, plugins: [{ name, source: './plugin', version: nativeVersion }] }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(data, null, 2), { flag: 'wx' })
}
