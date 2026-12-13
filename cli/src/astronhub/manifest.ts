import { resolve } from 'node:path'
import { satisfies, validRange } from 'semver'
import { parseDocument, stringify } from 'yaml'
import { z } from 'zod'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { digest, readOptional, writeAtomic } from './local-files'
import { parseResource } from './catalog'
import { parseProgram } from './toolchain-store'
import { serverKey, targetFor } from './mcp-config'

const identifier = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
export const item = z.object({
  id: identifier, ref: z.string().min(1), needs: z.array(identifier).max(100).default([]),
  range: z.string().optional(), agent: z.string().min(1).optional(),
  from: z.string().optional(), bin: z.string().optional(), packageId: z.number().int().positive().optional(),
  profile: z.string().optional(), set: z.array(z.string()).optional(), bearerEnv: z.string().optional()
}).strict()
export const organization = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  project: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional()
}).strict()
const schema = z.object({
  version: z.literal(1),
  organization: organization.optional(),
  platforms: z.array(z.string().regex(/^[a-z0-9]+-[a-z0-9]+$/)).optional(),
  cliNode: z.string().default('>=22'),
  resources: z.array(item).max(200)
}).strict()
export type Requirement = z.infer<typeof item>
export const pin = z.object({
  id: identifier, coordinate: z.string(), version: z.string().min(1), integrity: z.string().min(1),
  packageId: z.number().int().positive().optional()
}).strict()
export type Pin = z.infer<typeof pin>
export const lockSchema = z.object({
  version: z.literal(1), site: z.string(), platform: z.string(), manifestHash: z.string(),
  environment: z.object({ revision: z.string().regex(/^[a-f0-9]{64}$/), requirements: z.array(item).max(200) }).strict().optional(),
  resources: z.array(pin).max(200)
}).strict()

export const platform = process.platform + '-' + process.arch
export function manifestPath() { return resolve('astronhub.yaml') }
export function projectLockPath() { return resolve('astronhub.lock') }
export function invalid(message: string): never { throw new CliError(message, EXIT.validation) }

export function reference(entry: Requirement) {
  const kind = entry.ref.split(':')[0]
  if (kind === 'runtime' || kind === 'tool') {
    const spec = parseProgram(kind, entry.ref.slice(kind.length + 1))
    return { ...spec, kind, coordinate: kind + ':' + spec.name } as const
  }
  return parseResource(entry.ref)
}

function checkFields(entry: Requirement) {
  const ref = reference(entry)
  const { kind } = ref
  const program = kind === 'runtime' || kind === 'tool'
  if ((entry.agent && (program || kind === 'software')) || (!entry.agent && ['mcp', 'plugin'].includes(kind)) ||
      (!program && (entry.bin !== undefined || entry.from !== undefined)) ||
      (!program && kind !== 'software' && entry.packageId !== undefined) ||
      (kind !== 'mcp' && (entry.profile !== undefined || entry.set || entry.bearerEnv !== undefined))) {
    invalid('Unsupported or missing resource settings for ' + entry.id)
  }
  if (entry.range !== undefined && !validRange(entry.range)) invalid('Invalid version constraint for ' + entry.id)
  if (ref.kind === 'mcp') {
    const target = targetFor(entry.agent, serverKey(ref.namespace, ref.slug))
    return JSON.stringify([kind, target.path, target.key])
  }
  const agent = entry.agent ?? ''
  if (ref.kind === 'skill') {
    return JSON.stringify([kind, ['', 'generic', 'codex'].includes(agent) ? 'shared' : agent, ref.slug])
  }
  return ref.coordinate + ':' + agent
}

export function parseManifest(raw: string) {
  if (raw.length > 1024 * 1024) invalid('Project manifest is too large')
  let value: unknown
  try {
    const doc = parseDocument(raw, { strict: true, uniqueKeys: true })
    if (doc.errors.length || doc.warnings.length) invalid('Invalid YAML')
    value = doc.toJS({ maxAliasCount: 0 })
  } catch { invalid('Invalid astronhub.yaml. Use one YAML document without aliases or custom tags') }
  const parsed = schema.safeParse(value)
  if (!parsed.success) invalid('Invalid project field: ' + parsed.error.issues[0]?.path.join('.'))
  const manifest = parsed.data
  if (manifest.platforms && !manifest.platforms.includes(platform)) invalid('Unsupported project platform: ' + platform)
  if (!satisfies(process.versions.node, manifest.cliNode)) invalid('CLI Node version is incompatible with this project')
  const entries = new Map<string, Requirement>()
  const destinations = new Set<string>()
  for (const entry of manifest.resources) {
    const key = checkFields(entry)
    if (entries.has(entry.id) || destinations.has(key)) invalid('Duplicate id or resource target: ' + entry.id)
    entries.set(entry.id, entry)
    destinations.add(key)
  }
  const completed = new Set<string>()
  const visiting = new Set<string>()
  const ordered: Requirement[] = []
  function visit(id: string) {
    if (completed.has(id)) return
    if (visiting.has(id)) invalid('Dependency cycle at ' + id)
    const entry = entries.get(id)
    if (!entry) invalid('Unknown project dependency: ' + id)
    visiting.add(id)
    entry.needs.forEach(visit)
    visiting.delete(id)
    completed.add(id)
    ordered.push(entry)
  }
  entries.forEach(entry => visit(entry.id))
  return { ordered, manifestHash: digest(JSON.stringify(manifest)), organization: manifest.organization, definition: manifest }
}

export async function initProject(org?: string, project?: string) {
  const managed = org !== undefined || project !== undefined
  const selected = organization.safeParse({ id: org, project })
  if (managed && !selected.success) invalid('Specify an organization ID and an optional project key')
  const path = manifestPath()
  const previous = await readOptional(path)
  if (previous !== undefined) {
    const current = parseManifest(previous).organization
    if (managed && (current?.id !== org || current?.project !== project)) invalid('Existing project has a different organization or project key')
  } else {
    await writeAtomic(path, stringify({ version: 1, cliNode: '>=22',
      ...(managed ? { organization: selected.data } : {}), resources: [] }), undefined)
  }
  return { ok: true, path, changed: previous === undefined }
}
