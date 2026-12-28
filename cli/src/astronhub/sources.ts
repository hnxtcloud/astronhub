import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import {
  clearSource, readConfig, resolveSkillRegistry, setConfig, sourceKeys, sourceUrl,
  type SourceKey, type Sources
} from './config'
import { fetchDependencySources } from './dependency-sources'

const mappings: Record<SourceKey, { managers: string[]; env: string }> = {
  npmRegistry: { managers: ['npm', 'pnpm'], env: 'ASTRONHUB_NPM_REGISTRY' },
  mavenRepository: { managers: ['maven', 'mvn'], env: 'ASTRONHUB_MAVEN_REPOSITORY' },
  pypiIndex: { managers: ['pip', 'pypi', 'uv'], env: 'ASTRONHUB_PYPI_INDEX' },
  goProxy: { managers: ['go'], env: 'ASTRONHUB_GO_PROXY' }
}

export function sourceFor(manager: string) {
  const key = sourceKeys.find(k => mappings[k].managers.includes(manager))
  if (!key) throw new CliError('Expected npm, pnpm, maven, pip, uv or go', EXIT.usage)
  return key
}

export async function resolveSources(keys: readonly SourceKey[], registry?: string) {
  const config = await readConfig()
  const site = resolveSkillRegistry(config, registry)
  let remote: Sources | undefined
  const items = []
  for (const key of keys) {
    const { managers, env } = mappings[key]
    const override = process.env[env] || config[key]
    if (!override && site) remote ??= await fetchDependencySources(site)
    const url = override ? sourceUrl(key, override) : remote?.[key] ?? ''
    const source = process.env[env] ? 'environment' : config[key] ? 'local' : url ? 'server' : 'unset'
    items.push({ key, managers, url, source })
  }
  return items
}

export async function managerSource(manager: string, registry?: string) {
  const result = (await resolveSources([sourceFor(manager)], registry))[0]!
  if (!result.url) throw new CliError('No internal source for ' + manager, EXIT.usage,
    { next: 'Configure an approved URL with astronhub source set ' + manager + ' <url>' })
  return result.url
}

async function probe(url: string) {
  if (!url) return { ok: false, status: 'unset' }
  try {
    const signal = AbortSignal.timeout(5000)
    let response = await fetch(url, { method: 'HEAD', signal, redirect: 'manual' })
    if ([405, 501].includes(response.status)) {
      response = await fetch(url, { signal, redirect: 'manual', headers: { Range: 'bytes=0-0' } })
    }
    await response.body?.cancel()
    return { ok: response.ok, httpStatus: response.status, status: response.ok ? 'reachable'
      : [401, 403].includes(response.status) ? 'auth-required'
        : response.status >= 300 && response.status < 400 ? 'redirect' : 'http-error' }
  } catch { return { ok: false, status: 'unreachable' } }
}

export async function sourcesCommand(action: string, manager?: string, url?: string, registry?: string) {
  const key = manager ? sourceFor(manager) : undefined
  if (action === 'set' && key && url && !registry) {
    const config = await setConfig(key, url)
    return { ok: true, key, url: config[key] }
  }
  if (action === 'clear' && key && !url && !registry) return { ok: true, key, changed: await clearSource(key) }
  if (url || !['list', 'check'].includes(action)) {
    throw new CliError('Use source list|check [manager], set <manager> <url> or clear <manager>', EXIT.usage)
  }
  const items = await resolveSources(key ? [key] : sourceKeys, registry)
  if (action === 'list') return { ok: true, items }
  const checked = await Promise.all(items.map(async item => ({ ...item, ...await probe(item.url) })))
  return { ok: checked.every(item => item.ok), items: checked }
}
