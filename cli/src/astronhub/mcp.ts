import { mkdir, readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { lock } from 'proper-lockfile'
import { z } from 'zod'
import type { components } from '../../../web/src/api/generated/schema'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { configPath } from './config'
import { buildConnection, inspectConfig, serverKey, targetFor } from './mcp-config'
import { digest, readOptional, writeAtomic } from './local-files'
import { bindResourcePlan, resourceRevision, stalePlan } from './resource-plan'
import { applyPackage, installation, packagePlan, packageStatus } from './mcp-package'
import type { Catalog, Resource } from './catalog'

export interface McpOptions {
  expectPlanSha256?: string
  expectedIntegrity?: string
  agent?: string | string[]
  profile?: string
  set?: string | string[]
  bearerEnv?: string
  yes?: boolean
  dryRun?: boolean
  check?: boolean
}
const schema = z.object({
  site: z.string(), coordinate: z.string(), host: z.enum(['codex', 'claude-code', 'generic']),
  path: z.string(), key: z.string(), version: z.string(), profile: z.string(), fingerprint: z.string(),
  settings: z.array(z.string()), bearerEnv: z.string().optional(), environment: z.array(z.string()),
  installed: installation.optional()
})
type McpReceipt = z.infer<typeof schema>

function missing(names: string[]) { return names.filter(name => !process.env[name]) }
function root(site: string) { return resolve(dirname(configPath()), 'mcp', digest(site)) }
function id(path: string, coordinate: string) { return digest(path + '\n' + coordinate) + '.json' }

export async function listMcp(site: string) {
  const directory = root(site)
  const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const items = []
  for (const name of files.filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
    const text = await readOptional(join(directory, name))
    if (!text) continue
    const record = schema.parse(JSON.parse(text))
    if (record.site !== site || id(record.path, record.coordinate) !== name) throw new CliError('Invalid MCP receipt', EXIT.validation)
    const { coordinate, version, host, path, environment, profile } = record
    const missingEnv = missing(environment)
    let status = 'unverified'
    try {
      const current = inspectConfig(record, await readOptional(path))
      const local = await packageStatus(join(directory, name), record.installed)
      status = !current.present ? 'missing' : current.current !== record.fingerprint ? 'modified'
        : local && local !== 'installed' ? local
        : missingEnv.length ? 'missing-env' : 'configured'
    } catch { /* retain the unverified state for unreadable host configurations */ }
    items.push({ coordinate, version, host, path, profile, status, missingEnv, fingerprint: record.fingerprint })
  }
  return items
}

async function plan(catalog: Catalog, ref: Resource, options: McpOptions, file: string, previous?: McpReceipt) {
  const detail = await catalog.data<components['schemas']['McpConnectionProfilesResponse']>(
    `mcp-servers/${ref.namespace}/${ref.slug}/connection-profiles`)
  if (!Number.isSafeInteger(detail.revision) || !detail.revision || (ref.version && ref.version !== String(detail.revision))) {
    throw new CliError('MCP revision unavailable', EXIT.validation)
  }
  const local = 'localPackage' in detail && detail.localPackage != null
    ? packagePlan(detail.localPackage, file, detail.revision) : undefined
  const profiles = detail.profiles?.filter(item => local
    ? item.profileKey === 'local' && item.transportType === 'STDIO' && item.commandTemplate === 'xthub-local-package'
    : item.configurationAvailable && item.transportType !== 'CUSTOM' && item.commandTemplate !== 'xthub-local-package') ?? []
  const key = options.profile || (local ? 'local' : previous?.profile)
  const profile = key ? profiles.find(item => item.profileKey === key) : profiles.length === 1 ? profiles[0] : undefined
  if (!profile?.profileKey) throw new CliError('Select an available connection with --profile', EXIT.usage,
    { profiles: profiles.map(item => item.profileKey) })
  const keep = previous?.profile === profile.profileKey ? previous : undefined
  const settings = options.set === undefined ? keep?.settings ?? [] : [options.set].flat()
  const bearerEnv = options.bearerEnv ?? keep?.bearerEnv
  const host = targetFor(options.agent, ref.slug).host
  const { connection, environment } = buildConnection(local ? { ...profile, configurationAvailable: true } : profile, host, settings, bearerEnv)
  if (local) {
    if (local.config) connection.env = { ...connection.env as Record<string, string>, [local.config.variable]: local.config.directory }
    connection.command = local.launcher.command
    connection.args = [...local.launcher.args, ...connection.args as string[]]
  }
  return { connection, environment, settings, bearerEnv, profile: profile.profileKey, version: String(detail.revision), local }
}

export async function manageMcp(catalog: Catalog, ref: Resource, action: 'install' | 'update' | 'uninstall' | 'repair', options: McpOptions) {
  const { site } = catalog
  const { coordinate } = ref
  const target = targetFor(options.agent, serverKey(ref.namespace, ref.slug))
  const scope = target.host === 'codex' ? 'user' : 'project'
  const identity = { site, coordinate, host: target.host, path: target.path, scope }
  const file = join(root(site), id(target.path, coordinate))
  const preview = Boolean(options.dryRun || options.check)
  if (action === 'uninstall' && (ref.version || options.set || options.bearerEnv || options.profile)) {
    throw new CliError('Uninstall by unversioned MCP coordinate and --agent', EXIT.usage)
  }
  const write = !preview && options.yes
  if (write) {
    await mkdir(dirname(target.path), { recursive: true })
    await mkdir(dirname(file), { recursive: true })
  }
  const unlock = write ? await lock(target.path, { realpath: false }) : undefined
  try {
    const raw = await readOptional(file)
    const previous = raw === undefined ? undefined : schema.parse(JSON.parse(raw))
    if (previous && (previous.site !== site || previous.coordinate !== coordinate || previous.host !== target.host ||
        previous.path !== target.path || previous.key !== target.key)) throw new CliError('MCP receipt mismatch', EXIT.validation)
    if (!previous && action !== 'install') {
      if (options.expectPlanSha256 !== undefined) stalePlan()
      throw new CliError('MCP is not managed in this host configuration', EXIT.usage)
    }
    const source = await readOptional(target.path)
    const localStatus = await packageStatus(file, previous?.installed)
    if (localStatus === 'modified') throw new CliError('Managed MCP package has local changes', EXIT.validation)
    const bind = (intent: unknown) => bindResourcePlan(identity, { source, raw, localStatus }, { action, file, intent }, options.expectPlanSha256)
    const config = inspectConfig(target, source)
    if (config.present && config.current !== previous?.fingerprint) {
      if (options.expectPlanSha256 !== undefined) stalePlan()
      throw new CliError('MCP entry is unmanaged or has local changes', EXIT.validation)
    }
    if (action === 'repair' && previous && config.present && localStatus !== 'missing') {
      const missingEnv = missing(previous.environment)
      if (missingEnv.length) throw new CliError('Supply the missing environment variables in the host', EXIT.validation, { missingEnv })
      return { ok: true, operation: action, coordinate, ...target, scope, ...bind(previous.fingerprint),
        version: previous.version, fingerprint: previous.fingerprint, missingEnv, changed: false, dryRun: preview, status: 'configured' }
    }
    const next = action === 'uninstall' ? undefined : await plan(catalog, ref, options, file, previous)
    const text = config.present || next ? config.render(next?.connection) : source
    const fingerprint = next && inspectConfig(target, text).current
    const binding = bind({ fingerprint, profile: next?.profile, version: next?.version, settings: next?.settings,
      bearerEnv: next?.bearerEnv, missingEnv: missing(next?.environment ?? []) })
    if (options.expectedIntegrity && options.expectedIntegrity !== fingerprint) {
      throw new CliError('MCP configuration differs from lock', EXIT.validation)
    }
    if (action === 'repair' && (previous?.fingerprint !== fingerprint || previous?.version !== next?.version)) {
      throw new CliError('Published MCP profile changed. Review an explicit update', EXIT.validation)
    }
    const changed = !next || localStatus === 'missing' || !config.present || config.current !== fingerprint || previous?.version !== next.version ||
      previous?.profile !== next.profile || JSON.stringify(previous?.settings) !== JSON.stringify(next.settings) ||
      previous?.bearerEnv !== next.bearerEnv
    const result = { ok: true, coordinate, ...target, scope, ...binding, action, operation: action, requiresConfirmation: changed,
      dryRun: preview, version: next?.version ?? previous?.version, fingerprint: fingerprint ?? previous?.fingerprint,
      profile: next?.profile ?? previous?.profile, missingEnv: missing(next?.environment ?? []),
      ...(next?.local ? { localPackage: { kind: next.local.kind, files: next.local.selected, path: next.local.path, configDir: next.local.config?.directory } } : {}),
      ...(action === 'update' ? { updateAvailable: changed } : {}) }
    if (preview || !changed) return { ...result, changed: false, ...(preview ? { connection: next?.connection } : {}) }
    if (!options.yes) throw new CliError('Confirm MCP configuration changes with --yes', EXIT.usage,
      { next: 'Review the host command or URL with --dry-run before enabling it' })
    let receipt: string | undefined
    await applyPackage(catalog, ref, file, previous?.installed, next?.local, async installed => {
      receipt = next && JSON.stringify(schema.parse({ ...next, ...target, fingerprint, coordinate, site, installed }))
      if (await readOptional(file) !== raw || await readOptional(target.path) !== source) stalePlan()
      if (text !== undefined && source !== text) await writeAtomic(target.path, text, source)
      try {
        if (receipt) await writeAtomic(file, receipt, raw)
        else await rm(file)
      } catch (error) {
        if (source !== text && text !== undefined) {
          if (source !== undefined) await writeAtomic(target.path, source, text)
          else if (await readOptional(target.path) === text) await rm(target.path)
        }
        throw error
      }
    })
    return { ...result, changed: true, revision: resourceRevision({ source: text, raw: receipt, localStatus: next?.local ? 'installed' : undefined }),
      status: !next ? 'removed' : result.missingEnv.length ? 'missing-env' : 'configured' }
  } finally { await unlock?.() }
}
