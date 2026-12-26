import { readFile, realpath } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { lock } from 'proper-lockfile'
import defaultProfile from '../../astronhub/hosts.txt' with { type: 'text' }
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { CredentialsStore } from '../stores/credentials-store'
import { readConfig, registryUrl, resolveSkillRegistry } from './config'
import { readOptional, writeAtomic } from './local-files'

const start = '# BEGIN xthub hosts'
const end = '# END xthub hosts'
const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const windows = process.platform === 'win32'

interface HostsOptions {
  hostsFile?: string
  registry?: string
  dryRun?: boolean
  yes?: boolean
  json?: boolean
}

function mappings(text: string, strict = false) {
  const entries = new Map<string, Set<string>>()
  for (const [index, line] of text.split(/\r\n|\n|\r/).entries()) {
    const record = line.split('#', 1)[0]!.trim()
    if (!record) continue
    const [address = '', ...aliases] = record.split(/\s+/)
    const ipVersion = isIP(address)
    const names = aliases.map(hostname)
    if (!ipVersion || !names.length || (strict && names.some(name => !hostnamePattern.test(name) || name.length > 253))) {
      if (strict) throw new CliError(`Invalid hosts mapping on line ${index + 1}`, EXIT.validation)
      continue
    }
    const ip = ipVersion === 6 && !address.includes('%') ? new URL(`http://[${address}]/`).hostname.slice(1, -1) : address
    for (const name of names) {
      const addresses = entries.get(name) ?? new Set<string>()
      addresses.add(ip)
      entries.set(name, addresses)
    }
  }
  return entries
}

function hostname(alias: string) { return alias.toLowerCase().replace(/\.$/, '') }

async function readRemoteProfile(registryOverride: string | undefined): Promise<string | undefined> {
  let site: string
  try {
    site = registryUrl(resolveSkillRegistry(await readConfig(), registryOverride)).slice(0, -1)
  } catch {
    return undefined
  }
  let token: string | undefined
  try {
    token = process.env.ASTRONHUB_TOKEN?.trim() || await new CredentialsStore().getToken(site)
  } catch {
    token = undefined
  }
  try {
    const response = await fetch(`${site}/api/v1/cli/hosts`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(1000),
      redirect: 'error'
    })
    if (!response.ok) return undefined
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
    const envelope = body as Record<string, unknown>
    const data = typeof envelope.data === 'object' && envelope.data !== null && !Array.isArray(envelope.data)
      ? envelope.data as Record<string, unknown> : envelope
    return typeof data.content === 'string' && data.content.trim() ? data.content : undefined
  } catch {
    return undefined
  }
}

async function readProfile(path: string | undefined, registryOverride: string | undefined, useRemote: boolean) {
  if (path === undefined) return (useRemote ? await readRemoteProfile(registryOverride) : undefined) ?? defaultProfile
  try { return await readFile(path, 'utf8') }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    throw new CliError(`Cannot read hosts profile ${path}${code ? ` (${code})` : ''}`, EXIT.filesystem)
  }
}

function splitHosts(raw: string) {
  // Use Latin-1 as a byte-preserving view of the system file, including legacy comments.
  if (raw.includes('\0')) throw new CliError('Unsupported hosts file encoding', EXIT.validation)
  const bom = raw.startsWith('\xef\xbb\xbf') ? raw.slice(0, 3) : ''
  const lines = raw.slice(bom.length).match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? []
  const from = lines.findIndex(line => line.trim() === start)
  const to = lines.findIndex(line => line.trim() === end)
  if (from === -1 && to === -1) return { bom, before: lines.join(''), managed: '', after: '' }
  if (from === -1 || to <= from || lines.slice(from + 1).some((line, i) => line.trim() === start ||
      (line.trim() === end && from + 1 + i !== to))) {
    throw new CliError('Invalid xthub markers in hosts file', EXIT.validation)
  }
  return {
    bom,
    before: lines.slice(0, from).join(''),
    managed: lines.slice(from + 1, to).join(''),
    after: lines.slice(to + 1).join(''),
  }
}

export async function hostsCommand(action: string, profile: string | undefined, options: HostsOptions) {
  if (!['list', 'apply', 'remove'].includes(action) || (action === 'remove' && profile !== undefined) ||
      (action === 'list' && (options.yes || options.dryRun)) ||
      (options.hostsFile !== undefined && (typeof options.hostsFile !== 'string' || !options.hostsFile.trim()))) {
    throw new CliError('Use xthub hosts list [profile], apply [profile] or remove', EXIT.usage)
  }
  const write = action !== 'list' && !options.dryRun
  if (write && options.yes !== true) throw new CliError('Preview with --dry-run and confirm with --yes', EXIT.usage)
  const target = resolve(options.hostsFile ?? (windows
    ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts'))
  let release: Awaited<ReturnType<typeof lock>> | undefined
  try {
    const path = join(await realpath(dirname(target)), basename(target))
    const desired = action === 'remove' ? new Map<string, Set<string>>() :
      mappings(await readProfile(profile, options.registry, action === 'apply'), true)
    if (action !== 'remove' && !desired.size) throw new CliError('Hosts profile contains no mappings', EXIT.validation)
    if (write) release = await lock(path, { realpath: false, retries: { retries: 5, minTimeout: 25 } })
    const raw = await readOptional(path, 'latin1')
    if (raw === undefined) throw new CliError(`Hosts file does not exist at ${path}`, EXIT.filesystem)
    const { bom, before, managed, after } = splitHosts(raw)
    const externalMappings = mappings(before + after)
    const managedMappings = mappings(managed)
    const items = Array.from(desired, ([name, addresses]) => {
      const external = [...(externalMappings.get(name) ?? [])]
      const current = [...(managedMappings.get(name) ?? [])]
      const conflict = external.some(ip => !addresses.has(ip))
      const missing = [...addresses].filter(ip => !external.includes(ip) && !current.includes(ip))
      return { hostname: name, addresses: [...addresses], external, managed: current, missing, conflict }
    })
    const result = { path, items, managed: Array.from(managedMappings, ([hostname, addresses]) => ({ hostname, addresses: [...addresses] })) }
    if (action === 'list') return result

    const conflicts = items.filter(item => item.conflict)
    if (conflicts.length) throw new CliError(
      `Conflicting hosts entries outside the xthub block for ${conflicts.map(item => item.hostname).join(', ')}`,
      EXIT.validation, { path, conflicts })
    const managedAfter = items.map(({ hostname, addresses, external }) => ({ hostname, addresses: addresses.filter(ip => !external.includes(ip)) }))
      .filter(item => item.addresses.length)
    const records = managedAfter.flatMap(item => item.addresses.map(ip => `${ip} ${item.hostname}`))
    const eol = raw.match(/\r\n|\n|\r/)?.[0] ?? (windows ? '\r\n' : '\n')
    const block = records.length ? [start, ...records, end, ''].join(eol) : ''
    const separator = block && before && !/[\r\n]$/.test(before) ? eol : ''
    const next = bom + before + separator + block + after
    const wouldChange = next !== raw
    if (write && wouldChange) await writeAtomic(path, next, raw, { encoding: 'latin1', preservePermissions: true })
    return { ...result, managedAfter, wouldChange, changed: write && wouldChange }
  } catch (error) {
    if (error instanceof CliError) throw error
    const code = (error as NodeJS.ErrnoException).code
    if (write && !options.hostsFile && (code === 'EACCES' || code === 'EPERM')) {
      const privilege = windows ? 'from an elevated terminal' : 'with sudo'
      throw new CliError(`Cannot write the system hosts file. Rerun ${privilege}`, EXIT.filesystem)
    }
    throw new CliError(error instanceof Error ? error.message : 'Hosts operation failed', EXIT.filesystem)
  } finally { await release?.() }
}
