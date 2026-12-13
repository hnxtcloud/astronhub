import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { valid } from 'semver'
import { z } from 'zod'
import { SkillHubClient } from '../clients/skillhub-client'
import { extractZip } from '../platform/archive'
import { readBoundedResponseBody } from '../platform/download'
import { snapshotSkillDirectory } from '../services/skill-fingerprint'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { parseResource, type Catalog } from './catalog'
import { configPath, registryUrl } from './config'
import { digest, readOptional, writeAtomic } from './local-files'
import { invalid } from './ai-service'

const name = z.string().max(48).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
const base = {
  name, version: z.string().refine(value => valid(value) === value),
  description: z.string().min(1).max(500).regex(/^[^\p{Cc}]+$/u)
}
const model = z.string().min(1).max(512).regex(/^[^\p{Cc}]+$/u)
const kb = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/)
const instructions = z.string().min(1).max(32000)
const step = z.discriminatedUnion('action', [
  z.object({ action: z.literal('search'), kb, limit: z.number().int().min(1).max(20).default(5) }).strict(),
  z.object({ action: z.literal('respond'), model, instructions }).strict()
])
const schema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('agent'), model, instructions, kb: kb.optional() }).strict(),
  z.object({ ...base, kind: z.literal('workflow'), steps: z.array(step).min(1).max(12) }).strict(),
  z.object({ ...base, kind: z.literal('service'), type: z.enum(['web', 'api']),
    url: z.string().url(), owner: z.string().min(1).max(120), documentation: z.string().url().optional() }).strict()
])

export type Definition = z.infer<typeof schema>
export type DefinitionKind = Definition['kind']
export type DefinitionOptions = {
  namespace?: string; visibility?: string; yes?: boolean; dryRun?: boolean; input?: string; local?: boolean
}

function validate(value: unknown, kind: DefinitionKind) {
  const parsed = schema.safeParse(value)
  if (!parsed.success || parsed.data.kind !== kind) invalid('Invalid ' + kind + ' definition')
  const item = parsed.data
  if (item.kind === 'service') {
    registryUrl(item.url)
    if (item.documentation) registryUrl(item.documentation)
  }
  return item
}

async function fromFile(file: string, kind: DefinitionKind) {
  const text = await readOptional(file)
  if (!text || text.length > 512 * 1024) invalid('Expected a definition file of at most 512 KiB')
  let value: unknown
  try { value = JSON.parse(text) } catch { invalid('Expected a JSON definition') }
  return validate(value, kind)
}

function backing(kind: DefinitionKind, coordinate: string) {
  const resource = parseResource('skill:' + coordinate)
  const slug = kind + '-' + name.parse(resource.slug)
  const ref = kind + ':@' + resource.namespace + '/' + resource.slug
  return { ...resource, slug, ref }
}

function client(catalog: Catalog) { return new SkillHubClient(catalog.site, catalog.credentialForSite(catalog.site)) }

export async function publishDefinition(catalog: Catalog, kind: DefinitionKind, file: string, options: DefinitionOptions) {
  const item = await fromFile(file, kind)
  const { namespace, slug, ref } = backing(kind, '@' + (options.namespace ?? 'global') + '/' + item.name)
  const visibility = (options.visibility ?? 'namespace-only').replaceAll('-', '_').toUpperCase()
  if (!['PUBLIC', 'NAMESPACE_ONLY', 'PRIVATE'].includes(visibility)) throw new CliError('Invalid visibility', EXIT.usage)
  if (!options.dryRun && !options.yes) throw new CliError('Preview publishing with --dry-run and confirm with --yes', EXIT.usage)
  const metadata = ['---', 'name: ' + slug, 'description: ' + JSON.stringify(item.description),
    'version: ' + JSON.stringify(item.version), 'x-astron-kind: ' + kind, '---', '',
    'Read astronhub.json as a declarative AstronHub ' + kind + ' definition. Review its scope before use.', ''].join('\n')
  const bytes = zipSync({ 'SKILL.md': strToU8(metadata), 'astronhub.json': strToU8(JSON.stringify(item, null, 2)) })
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' })
  const api = client(catalog)
  const filename = slug + '.zip'
  const validation = await api.validatePublish(namespace, blob, visibility, filename, true)
  if (!validation.valid || validation.resolvedSlug !== slug || validation.resolvedVersion !== item.version) {
    throw new CliError('Registry validation failed or resolved a different identity', EXIT.validation, { errors: validation.errors })
  }
  if (options.dryRun) return { ok: true, dryRun: true, ref, visibility, validation }
  if (validation.warnings.length) throw new CliError('Resolve publication warnings before submission', EXIT.validation, { warnings: validation.warnings })
  const result = await api.publish(namespace, blob, visibility, filename, true)
  return { ok: true, ref, result }
}

async function fetchDefinition(catalog: Catalog, kind: DefinitionKind, coordinate: string) {
  const { namespace, slug, version, ref } = backing(kind, coordinate)
  const api = client(catalog)
  const release = await api.resolve(namespace, slug, version)
  if (release.namespace !== namespace || release.slug !== slug || valid(release.version) !== release.version ||
      (version && version !== release.version)) invalid('Published identity mismatch')
  const bytes = await readBoundedResponseBody(await api.download(namespace, slug, release.version), 1024 * 1024)
  const stage = await mkdtemp(join(tmpdir(), 'astronhub-definition-'))
  try {
    await extractZip(bytes, stage)
    const snapshot = await snapshotSkillDirectory(stage)
    if (snapshot.fingerprint !== release.fingerprint || Object.keys(snapshot.files).sort().join(',') !== 'SKILL.md,astronhub.json') {
      invalid('Published definition integrity mismatch')
    }
    const item = await fromFile(join(stage, 'astronhub.json'), kind)
    if (kind + '-' + item.name !== slug || item.version !== release.version) invalid('Definition does not match the approved release')
    return { ref, item, fingerprint: release.fingerprint }
  } finally { await rm(stage, { recursive: true, force: true }) }
}

export async function definitionCommand(catalog: Catalog, kind: DefinitionKind, action: string,
  value: string | undefined, options: DefinitionOptions) {
  if (action === 'list' || action === 'search') {
    const result = await client(catalog).search(value || kind + '-', 100)
    const entries = result.items.filter(item => item.slug.startsWith(kind + '-'))
    return { ok: true, items: entries.map(item => ({
      ref: kind + ':@' + item.namespace + '/' + item.slug.slice(kind.length + 1),
      version: item.latestVersion, summary: item.summary
    })) }
  }
  if (!value) throw new CliError('Specify a definition file or coordinate', EXIT.usage)
  if (action === 'publish') return publishDefinition(catalog, kind, value, options)
  const root = join(dirname(configPath()), 'definitions', digest(catalog.site), kind)
  if (action === 'import' || action === 'add') {
    const result = action === 'import' ? { item: await fromFile(value, kind), ref: null, fingerprint: null }
      : await fetchDefinition(catalog, kind, value)
    const id = result.ref ?? kind + ':local/' + result.item.name
    const path = join(root, digest(id + '@' + result.item.version) + '.json')
    const text = JSON.stringify(result)
    const current = await readOptional(path)
    if (current !== undefined && text !== current) invalid('A different definition already exists at this version')
    if (!options.dryRun && current === undefined) await writeAtomic(path, text, undefined)
    return { ok: true, ...result, id, path, dryRun: Boolean(options.dryRun), changed: !options.dryRun && current === undefined }
  }
  if (action !== 'info' && action !== 'run') throw new CliError('Use list, search, info, import, publish, add or run', EXIT.usage)
  let item: Definition
  if (options.local) {
    const match = /^(local\/[a-z0-9-]+|@[a-z0-9-]+\/[a-z0-9-]+)@([^@]+)$/.exec(value)
    if (!match || !valid(match[2])) throw new CliError('Specify local/name@version or @namespace/name@version', EXIT.usage)
    const id = kind + ':' + match[1]
    const raw = await readOptional(join(root, digest(id + '@' + match[2]) + '.json'))
    if (!raw) invalid('Definition is not installed')
    const stored: unknown = JSON.parse(raw)
    if (!stored || typeof stored !== 'object' || !('item' in stored)) invalid('Invalid local definition')
    item = validate(stored.item, kind)
    if (item.version !== match[2] || !match[1]!.endsWith('/' + item.name)) invalid('Unexpected local identity')
    if (action === 'run' && match[1]!.startsWith('@')) {
      const approved = await fetchDefinition(catalog, kind, value)
      if (JSON.stringify(item) !== JSON.stringify(approved.item)) invalid('Installed definition differs from approved release')
    }
  } else item = (await fetchDefinition(catalog, kind, value)).item
  if (action === 'info') return { ok: true, item }
  const { runDefinition } = await import('./workflow')
  return runDefinition(item, options)
}
