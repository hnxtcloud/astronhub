import type { components } from '../../../web/src/api/generated/schema'
import { SkillHubClient } from '../clients/skillhub-client'
import { CredentialsStore } from '../stores/credentials-store'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { readConfig, registryUrl, resolveSkillRegistry } from './config'
import { softwareMetadata } from './software-metadata'

type Schema = components['schemas']
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
export type Kind = Lowercase<NonNullable<Schema['CapabilityCatalogItem']['type']>>
export interface Resource {
  kind: Kind
  coordinate: string
  slug: string
  namespace: string
  version?: string
}

export function parseResource(input: string): Resource {
  const match = /^(skill|plugin|mcp|software):(?:@([a-z0-9][a-z0-9-]*)\/)?([a-z0-9][a-z0-9._-]*)(?:@([a-zA-Z0-9][a-zA-Z0-9._+-]*))?$/.exec(input)
  if (!match || (match[1] === 'software' && match[2]) || match[3]!.endsWith('.')) {
    throw new CliError('Expected kind:@namespace/slug or software:slug with optional @version', EXIT.usage)
  }
  const kind = match[1] as Kind
  const namespace = match[2] ?? 'global'
  const slug = match[3]!
  const coordinate = kind === 'software' ? `software:${slug}` : `${kind}:@${namespace}/${slug}`
  return { kind, coordinate, namespace, slug, ...(match[4] ? { version: match[4] } : {}) }
}

export interface CatalogOptions {
  registry?: string
  token?: string
  json?: boolean
}

export class Catalog {
  protected constructor(readonly site: string, private readonly token?: string) {}

  // An offline project can serve a separate pinned release for each entry.
  forResource?(id: string): Catalog

  skillClient(): SkillHubClient { return new SkillHubClient(this.site, this.token) }

  credentialForSite(site: string) {
    return site === this.site ? this.token : undefined
  }

  static async connect(options: CatalogOptions) {
    const site = resolveSkillRegistry(await readConfig(), options.registry)
    if (!site) throw new CliError('Configure skillRegistry or pass --registry <xthub URL>', EXIT.usage)
    const root = registryUrl(site).slice(0, -1)
    return new Catalog(root, options.token || process.env.ASTRONHUB_TOKEN || await new CredentialsStore().getToken(root))
  }

  async request(path: string, method: Method = 'GET', binary = false, body?: unknown) {
    let response: Response
    try {
      response = await fetch(`${this.site}/api/v1/${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(binary ? 1_800_000 : 30_000),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: {
          Accept: binary ? 'application/octet-stream' : 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {})
        }
      })
    } catch {
      throw new CliError('Cannot reach xthub', EXIT.network, { code: 'OFFLINE', retryable: true })
    }
    if (!response.ok) {
      await response.body?.cancel()
      const denied = [401, 403].includes(response.status)
      const code = response.status === 401 ? 'AUTH_EXPIRED' : response.status === 403 ? 'FORBIDDEN'
        : response.status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR'
      throw new CliError(`xthub request failed (HTTP ${response.status})`, denied ? EXIT.auth : EXIT.network,
        { status: response.status, code, retryable: response.status >= 500 || response.status === 401,
          ...(denied ? { next: 'Check login and token scopes' } : {}) })
    }
    return response
  }

  async data<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
    const response = await this.request(path, method, false, body)
    const result: unknown = await response.json().catch(() => null)
    if (!result || typeof result !== 'object' || !('code' in result) || result.code !== 0 ||
        !('data' in result) || !result.data || typeof result.data !== 'object') {
      throw new CliError('Invalid xthub response', EXIT.validation)
    }
    return result.data as T
  }

  async search(query: string, options: { type?: string; page?: number; limit?: number; json?: boolean }) {
    const type = String(options.type ?? 'all').toUpperCase()
    const page = Number(options.page ?? 0)
    const size = Number(options.limit ?? 20)
    if (!['ALL', 'SKILL', 'PLUGIN', 'MCP', 'SOFTWARE'].includes(type) ||
        !Number.isSafeInteger(page) || page < 0 || page > 99 || !Number.isSafeInteger(size) || size < 1 || size > 100) {
      throw new CliError('Expected a catalog type, nonnegative page and limit 1-100', EXIT.usage)
    }
    // The catalog matches software names, slugs and descriptions, not the coordinate prefix.
    const includesSoftware = type === 'ALL' || type === 'SOFTWARE'
    const softwareQuery = includesSoftware ? /^software:(.+)$/i.exec(query.trim())?.[1] : undefined
    const params = new URLSearchParams({
      q: softwareQuery ?? query, type: softwareQuery ? 'SOFTWARE' : type, page: String(page), size: String(size)
    })
    const data = await this.data<Schema['PageResponseCapabilityCatalogItem']>(`catalog/search?${params}`)
    if (!Array.isArray(data.items)) throw new CliError('Invalid catalog page', EXIT.validation)
    if (options.json) return { ok: true, ...data }
    if (!data.items.length && page === 0 && includesSoftware) {
      return this.token
        ? 'No resources found. For software, check that your token has the software:read scope.'
        : 'No resources found. Guests can only see software with guest access enabled. Run xthub login to search as a user.'
    }
    return data.items.map(item => [item.coordinate, item.version, item.displayName, item.summary].filter(Boolean).join('  ')).join('\n') || 'No resources found.'
  }

  async match(task: string, agent?: string) {
    const words = [...new Set(task.toLowerCase().match(/[\p{L}\p{N}._-]+/gu) ?? [])].slice(0, 8)
    if (!words.length || task.length > 500) throw new CliError('Describe a task in up to 500 characters', EXIT.usage)
    const query = task.trim()
    const pages = await Promise.all([query, ...words.filter(word => word !== query.toLowerCase()).slice(0, 3)]
      .map(q => this.search(q, { json: true, limit: 30 })))
    const candidates = new Map<string, Schema['CapabilityCatalogItem']>()
    for (const page of pages) {
      if (typeof page === 'string') continue
      for (const item of page.items ?? []) if (item.coordinate) candidates.set(item.coordinate, item)
    }
    const items = [...candidates.values()].map(item => {
      const title = [item.displayName, item.coordinate].join(' ').toLowerCase()
      const summary = item.summary?.toLowerCase() ?? ''
      const matched = words.filter(word => title.includes(word) || summary.includes(word))
      const hostMatch = agent && item.targets?.length ? item.targets.includes(agent) : undefined
      const score = Number(title.includes(query.toLowerCase())) * 5 + Number(Boolean(hostMatch)) * 3 +
        matched.reduce((total, word) => total + (title.includes(word) ? 2 : 1), 0)
      return { ...item, score, matched, hostMatch }
    }).sort((a, b) => b.score - a.score)
    return { ok: true, task: query, items: items.slice(0, 20) }
  }

  software(slug: string) {
    return this.data<Schema['SoftwareAppDetailResponse']>(`software/apps/${slug}`)
  }

  async info(resource: Resource) {
    const { kind, namespace, slug, coordinate, version } = resource
    const key = `${namespace}/${slug}`
    if (kind === 'skill') {
      const detail = await this.skillClient().resolve(namespace, slug, version)
      return { ok: true, coordinate, detail }
    }
    if (kind === 'software') {
      const response = await this.software(slug)
      const detail = { ...response, releases: response.releases?.map(release => ({
        ...release, packages: release.packages?.map(pkg => ({ ...pkg, ...softwareMetadata(pkg) }))
      })) }
      if (version) {
        detail.releases = detail.releases?.filter(r => r.displayVersion === version) ?? []
        if (!detail.releases.length) throw new CliError('Software version unavailable', EXIT.validation)
      }
      return { ok: true, coordinate, detail }
    }
    if (kind === 'plugin') {
      const path = `plugins/${key}/versions` + (version ? `/${encodeURIComponent(version)}` : '')
      return { ok: true, coordinate, detail: await this.data<Schema['PublishedPluginView'] | Schema['PublishedPluginReleaseView']>(path) }
    }
    const detail = await this.data<Schema['McpConnectionProfilesResponse']>(`mcp-servers/${key}/connection-profiles`)
    if (version && String(detail.revision) !== version) throw new CliError('MCP revision unavailable', EXIT.validation)
    return { ok: true, coordinate, detail }
  }
}
