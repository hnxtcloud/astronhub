import { createHash } from 'node:crypto'
import { rcompare, valid } from 'semver'
import { z } from 'zod'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { readConfig, registryUrl, resolveSkillRegistry } from './config'
import { resolveSources } from './sources'

export type FailureFile = { path: string; role: string; before: string | null; after: string }
export function fail(code: string, exitCode: number, files: FailureFile[] = []): never {
  const retryable = ['LOCK_CONFLICT', 'STALE_PLAN', 'OFFLINE', 'AUTH_EXPIRED'].includes(code)
  throw new CliError('Dependency operation failed: ' + code, exitCode, {
    code, retryable, changed: files.length > 0, files
  })
}

export function packageName(name: string) {
  if (typeof name !== 'string' || name.length > 214 || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)
    || /^(node_modules|favicon\.ico|constructor|prototype)$/i.test(name)) fail('INVALID_PACKAGE', EXIT.usage)
  return name
}

export async function dependencySource(override?: string) {
  const site = registryUrl(resolveSkillRegistry(await readConfig(), override))
  const source = (await resolveSources(['npmRegistry'], site))[0]!
  if (!source.url) fail('SOURCE_UNSET', EXIT.usage)
  return { site, registry: source.url, source: source.key, origin: source.source }
}

async function request(url: URL) {
  const headers = new Headers({ accept: 'application/json' })
  const token = process.env.ASTRONHUB_NPM_TOKEN
  if (token) headers.set('authorization', 'Bearer ' + token)
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) })
    .catch(() => fail('OFFLINE', EXIT.network))
  if (response.ok && response.body) return response.body
  await response.body?.cancel()
  if (response.status === 401) fail('AUTH_EXPIRED', EXIT.auth)
  if (response.status === 403) fail('FORBIDDEN', EXIT.auth)
  if (response.status === 404) fail('NOT_FOUND', EXIT.validation)
  fail('OFFLINE', EXIT.network)
}

async function metadata<T extends z.ZodTypeAny>(url: URL, schema: T): Promise<z.output<T>> {
  const body = await request(url)
  const parts: Buffer[] = []
  let size = 0
  try {
    for await (const part of body) {
      if ((size += part.length) > 32 * 1024 * 1024) fail('INVALID_METADATA', EXIT.validation)
      parts.push(Buffer.from(part))
    }
  } catch (error) {
    if (error instanceof CliError) throw error
    fail('OFFLINE', EXIT.network)
  }
  try { return schema.parse(JSON.parse(Buffer.concat(parts).toString())) }
  catch { fail('INVALID_METADATA', EXIT.validation) }
}

const searchResult = z.object({
  total: z.number().int().nonnegative().optional(),
  objects: z.array(z.object({ package: z.object({ name: z.string(), description: z.string().nullish(), version: z.string() }) }))
})
const packument = z.object({
  name: z.string(),
  'dist-tags': z.record(z.string()).optional(),
  versions: z.record(z.object({
    deprecated: z.union([z.string(), z.boolean()]).optional(),
    dist: z.object({ integrity: z.string().optional(), tarball: z.string().optional() }).optional()
  }))
})
function exact(version: string) { return valid(version) === version }

export async function searchDependencies(registry: string, term: string, page: number, limit: number) {
  const url = new URL('-/v1/search', registry)
  url.search = new URLSearchParams({ text: term, from: String(page * limit), size: String(limit) }).toString()
  const data = await metadata(url, searchResult)
  const items = data.objects.slice(0, limit).map(({ package: pkg }) => ({
    name: packageName(pkg.name), description: (pkg.description ?? '').slice(0, 2048),
    latest: exact(pkg.version) ? pkg.version : null
  }))
  const last = items.length < limit || (data.total !== undefined && page * limit + items.length >= data.total)
  return { ok: true, source: 'npmRegistry', registry, page, limit, last, items }
}

async function readPackage(registry: string, name: string) {
  const path = packageName(name)
  // The xthub proxy accepts literal scope separators, some npm registries require %2f.
  const data = await metadata(new URL(path, registry), packument).catch(error => {
    if (path.startsWith('@') && error instanceof CliError && error.details.code === 'NOT_FOUND') {
      return metadata(new URL(path.replace('/', '%2f'), registry), packument)
    }
    throw error
  })
  if (data.name !== name) fail('INVALID_METADATA', EXIT.validation)
  return data
}

const sri = /^(sha512|sha384|sha256)-([A-Za-z0-9+/]+={0,2})$/
export async function versions(registry: string, name: string, requested?: string) {
  const data = await readPackage(registry, name)
  const versions = Object.keys(data.versions).filter(v => exact(v) && (!requested || v === requested)).sort(rcompare).map(version => {
    const info = data.versions[version]!
    const integrity = info.dist?.integrity
    return { version, integrity: integrity && sri.test(integrity) ? integrity : null, deprecated: Boolean(info.deprecated) }
  })
  if (requested && !versions.length) fail('NOT_FOUND', EXIT.validation)
  const distTags = Object.fromEntries(Object.entries(data['dist-tags'] ?? {})
    .filter(([k, v]) => /^[\w.-]+$/.test(k) && exact(v)))
  return { ok: true, source: 'npmRegistry', registry, name, versions, distTags }
}

export async function verifyPackage(registry: string, name: string, version: string) {
  const data = await readPackage(registry, name)
  const entry = data.versions[version]
  if (!entry) fail('NOT_FOUND', EXIT.validation)
  const integrity = entry.dist?.integrity ?? ''
  const match = sri.exec(integrity)
  const target = entry.dist?.tarball && URL.canParse(entry.dist.tarball) ? new URL(entry.dist.tarball) : null
  if (!match || !target || !target.href.startsWith(registry) || target.search || target.hash) fail('UNSUPPORTED', EXIT.validation)
  const hash = createHash(match[1]!)
  const body = await request(target)
  try {
    for await (const chunk of body) hash.update(chunk)
  } catch { fail('OFFLINE', EXIT.network) }
  if (hash.digest('base64') !== match[2]) fail('INTEGRITY_MISMATCH', EXIT.validation)
  return integrity
}
