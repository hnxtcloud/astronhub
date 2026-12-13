import { digest } from './local-files'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'smol-toml'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import type { components } from '../../../web/src/api/generated/schema'

export type Host = 'codex' | 'claude-code' | 'generic'
export type Profile = components['schemas']['McpConnectionProfileResponse']
export type Connection = Record<string, string | string[] | Record<string, string>>
export type Target = { host: Host; path: string; key: string }

export function serverKey(namespace: string, slug: string) {
  return namespace === 'global' ? slug : namespace + '--' + slug
}

export function targetFor(host: unknown, name: string): Target {
  if (host !== 'codex' && host !== 'claude-code' && host !== 'generic') {
    throw new CliError('Specify --agent codex, claude-code or generic', EXIT.usage)
  }
  const path = host === 'codex' ? resolve(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml') : resolve('.mcp.json')
  return { host, path, key: name }
}

function invalid(message: string): never { throw new CliError(message, EXIT.validation) }
function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function buildConnection(profile: Profile, host: Host, settings: string[], bearer?: string) {
  if (!profile.configurationAvailable || profile.transportType === 'CUSTOM') invalid('Profile has no supported configuration')
  const vars = new Map<string, { secret: boolean; required: boolean; value?: string }>()
  for (const variable of profile.variables ?? []) {
    const name = variable.name
    if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || vars.has(name) || name === '__proto__') invalid('Invalid MCP variable')
    const secret = Boolean(variable.secret)
    if (secret && variable.defaultValue != null) invalid('Secret defaults are forbidden')
    vars.set(name, { secret, required: Boolean(variable.required), ...(variable.defaultValue != null ? { value: variable.defaultValue } : {}) })
  }
  for (const setting of settings) {
    const eq = setting.indexOf('=')
    const variable = eq > 0 && vars.get(setting.slice(0, eq))
    if (!variable || variable.secret) invalid('--set requires a declared non-secret NAME=value')
    variable.value = setting.slice(eq + 1)
  }

  const environment = new Set<string>()
  const expand = (text: string, url = false) => text.replace(/\$\{([^}]+)\}/g, (_, name: string) => {
    const variable = vars.get(name)
    if (!variable) invalid('Undeclared variable in MCP template')
    if (variable.value !== undefined) return url ? encodeURIComponent(variable.value) : variable.value
    if (host === 'codex' || variable.secret) invalid('Do not embed secret values in URLs or command arguments. Use a compatible environment-based profile')
    environment.add(name)
    return '${' + name + '}'
  })
  const connection: Connection = {}
  if (profile.transportType === 'STDIO') {
    if (!profile.commandTemplate || /[\r\n\0]/.test(profile.commandTemplate) || bearer) invalid('Invalid stdio profile or bearer option')
    connection.command = expand(profile.commandTemplate)
    connection.args = (profile.arguments ?? []).map(arg => expand(arg))
    const env: Record<string, string> = {}
    for (const [name, variable] of vars) {
      if (variable.value !== undefined) env[name] = variable.value
      else if (variable.required || variable.secret) {
        environment.add(name)
        if (host !== 'codex') env[name] = '${' + name + '}'
      }
    }
    if (Object.keys(env).length) connection.env = env
    if (host === 'codex' && environment.size) connection.env_vars = [...environment]
  } else if (profile.transportType === 'STREAMABLE_HTTP' || profile.transportType === 'LEGACY_HTTP_SSE') {
    if (!profile.endpointTemplate || (host === 'codex' && profile.transportType === 'LEGACY_HTTP_SSE')) invalid('Unsupported MCP transport for this host')
    connection.url = expand(profile.endpointTemplate, true)
    let url: URL
    try { url = new URL(connection.url) } catch { invalid('Invalid MCP URL') }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) invalid('Invalid MCP URL')
    if (host !== 'codex') connection.type = profile.transportType === 'STREAMABLE_HTTP' ? 'http' : 'sse'
    if (bearer) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(bearer)) invalid('Expected a bearer token environment variable name')
      if (host === 'codex') connection.bearer_token_env_var = bearer
      else connection.headers = { Authorization: 'Bearer ${' + bearer + '}' }
      environment.add(bearer)
    }
  } else invalid('Unsupported MCP transport')
  return { connection, environment: [...environment] }
}

function decode(host: Host, text: string) {
  let root: unknown
  try { root = host === 'codex' ? parse(text) : JSON.parse(text) }
  catch { invalid('Malformed host configuration') }
  if (!record(root)) invalid('Expected a host configuration object')
  const key = host === 'codex' ? 'mcp_servers' : 'mcpServers'
  const servers = root[key] === undefined ? {} : root[key]
  if (!record(servers)) invalid('Malformed MCP server table')
  return { root, servers }
}

function block(target: Target, newline: string) {
  const tag = 'astronhub:mcp:' + target.key
  return { start: '# begin ' + tag + newline, end: '# end ' + tag + newline }
}

export function inspectConfig(target: Target, text: string | undefined) {
  const { host, key } = target
  const { root, servers } = decode(host, text ?? (host === 'codex' ? '' : '{}'))
  const present = Object.hasOwn(servers, key)
  const current = present ? digest(JSON.stringify(servers[key])) : undefined
  function render(connection?: Connection) {
    const others = { ...servers }
    delete others[key]
    if (host !== 'codex') {
      root.mcpServers = connection ? { ...others, [key]: connection } : others
      return JSON.stringify(root, null, 2) + '\n'
    }
    let source = text ?? ''
    const newline = source.includes('\r\n') ? '\r\n' : '\n'
    const markers = block(target, newline)
    const { start, end } = present && !source.includes(markers.start) ? block(target, '\n') : markers
    const from = source.indexOf(start)
    const to = source.indexOf(end)
    if (present) {
      if (from < 0 || to <= from || from !== source.lastIndexOf(start) || to !== source.lastIndexOf(end)) invalid('Cannot identify the managed Codex block')
      source = source.slice(0, from) + source.slice(to + end.length)
    } else if (from >= 0 || to >= 0) invalid('Codex block already exists')
    if (connection) {
      const body = stringify({ mcp_servers: { [key]: connection } }).trim().replace(/\r?\n/g, newline)
      source = source + (source && !source.endsWith('\n') ? newline : '') + markers.start + body + newline + markers.end
    }
    const after = decode(host, source)
    const { mcp_servers: beforeServers, ...beforeOther } = root
    const { mcp_servers: afterServers, ...afterOther } = after.root
    if ((beforeServers && !record(beforeServers)) || (afterServers && !record(afterServers)) ||
        !isDeepStrictEqual(beforeOther, afterOther) ||
        !isDeepStrictEqual(structuredClone(after.servers), structuredClone(connection ? { ...others, [key]: connection } : others))) {
      invalid('Cannot preserve unrelated Codex configuration')
    }
    return source
  }
  return { present, current, render }
}
