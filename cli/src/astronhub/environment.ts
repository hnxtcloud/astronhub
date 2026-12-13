import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import type { Catalog, CatalogOptions } from './catalog'
import { digest, readOptional } from './local-files'
import { invalid, item, lockSchema, organization, parseManifest, reference, type Requirement } from './manifest'

type Organization = z.infer<typeof organization>
const layer = z.enum(['ENTERPRISE', 'DEPARTMENT', 'POSITION', 'PROJECT', 'PERSONAL'])
const revision = z.number().int().nonnegative()
const origin = z.object({ layer, key: z.string().min(1), revision })
const rule = item.omit({ set: true }).extend({
  mandatory: z.boolean().default(false), approvalRequired: z.boolean().default(false), denied: z.boolean().default(false)
}).strict()
const profile = z.object({
  layer, key: z.string().nullish(), revision, resources: z.array(rule).max(200)
}).strict()
const assignment = z.object({
  userId: z.string().min(1), revision, department: z.string().max(256).nullish(),
  position: z.string().nullish(), projects: z.array(z.string()).max(100)
}).strict()
const resolution = z.object({
  identity: z.object({
    organizationId: z.string(), membershipId: z.string().min(1), userId: z.string().min(1),
    organizationAuthorityVersion: revision, membershipAuthorityVersion: revision
  }),
  department: z.string().nullish(), position: z.string().nullish(), projects: z.array(z.string()),
  project: z.string().nullish(), layers: z.array(origin), deniedCoordinates: z.array(z.string()),
  resources: z.array(z.object({
    rule, origin, source: z.string(), approvalRequired: z.boolean(), allowed: z.boolean()
  })).max(200)
})

export type EnvironmentOptions = CatalogOptions & {
  org?: string; projectKey?: string; layer?: string; key?: string; user?: string
  file?: string; yes?: boolean; page?: number; limit?: number
}

function root(id: string) { return 'cli/organizations/' + encodeURIComponent(id) + '/environment/' }

async function resolveEnvironment(catalog: Catalog, org: Organization) {
  const query = org.project ? '?project=' + encodeURIComponent(org.project) : ''
  const checked = resolution.safeParse(await catalog.data<unknown>(root(org.id) + 'resolve' + query))
  if (!checked.success || checked.data.identity.organizationId !== org.id ||
      (checked.data.project ?? undefined) !== org.project || (org.project && !checked.data.projects.includes(org.project))) {
    invalid('Invalid environment response or organization mismatch')
  }
  const data = checked.data
  for (const selection of data.resources) {
    const ref = reference(selection.rule)
    const source = ref.kind === 'runtime' || ref.kind === 'tool' ? selection.rule.from ?? 'software:' + ref.name : ref.coordinate
    if (selection.rule.denied || selection.source !== source ||
        (selection.rule.approvalRequired && !selection.approvalRequired) ||
        (selection.allowed && data.deniedCoordinates.includes(source))) invalid('Inconsistent environment policy')
  }
  return data
}

export async function environmentCommand(catalog: Catalog, action: string, options: EnvironmentOptions) {
  if (action === 'list') {
    const page = Number(options.page ?? 0)
    const size = Number(options.limit ?? 20)
    if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(size) || size < 1 || size > 100) invalid('Invalid page or limit')
    return { ok: true, ...await catalog.data<object>(`organizations?page=${page}&size=${size}`) }
  }
  const parsed = organization.safeParse({ id: options.org, project: options.projectKey })
  if (!parsed.success) throw new CliError('Expected --org ID and optional --project-key KEY', EXIT.usage)
  const org = parsed.data
  const path = root(org.id)
  if (action === 'resolve') return { ok: true, ...await resolveEnvironment(catalog, org) }
  if (action === 'profile') {
    const selected = layer.safeParse(options.layer?.toUpperCase())
    if (!selected.success) invalid('Use --layer enterprise, department, position, project or personal')
    const params = new URLSearchParams({ layer: selected.data })
    if (options.key) params.set('key', options.key)
    return { ok: true, profile: await catalog.data(path + 'profile?' + params) }
  }
  if (action === 'assignment' && options.user) {
    return { ok: true, assignment: await catalog.data(path + 'assignment?userId=' + encodeURIComponent(options.user)) }
  }
  if ((action !== 'set' && action !== 'assign') || !options.file || !options.yes) {
    throw new CliError('Use env list, resolve, profile, assignment --user ID, set or assign --file <json> --yes', EXIT.usage)
  }
  const raw = await readOptional(options.file)
  if (!raw || raw.length > 1024 * 1024) invalid('Missing or oversized environment JSON')
  let value: unknown
  try { value = JSON.parse(raw) } catch { invalid('Invalid environment JSON') }
  if (action === 'assign') {
    const input = assignment.safeParse(value)
    if (!input.success) invalid('Expected userId, revision, optional position and projects')
    return { ok: true, assignment: await catalog.data(path + 'assignment', 'PUT', input.data) }
  }
  const input = profile.safeParse(value)
  if (!input.success) invalid('Invalid environment profile field: ' + input.error.issues[0]?.path.join('.'))
  const destination = input.data.layer === 'PERSONAL' ? 'personal' : 'profile'
  return { ok: true, profile: await catalog.data(path + destination, 'PUT', input.data) }
}

function lockedEnvironment(original?: string) {
  if (!original) invalid('A managed project needs an online setup before local verification')
  let value: unknown
  try { value = JSON.parse(original) } catch { invalid('Invalid managed project lock') }
  const parsed = lockSchema.safeParse(value)
  if (!parsed.success || !parsed.data.environment) invalid('Missing managed project lock')
  return parsed.data.environment
}

function effectiveManifest(source: ReturnType<typeof parseManifest>, environment: { revision: string; requirements: Requirement[] }) {
  const manifest = parseManifest(JSON.stringify({ ...source.definition, resources: environment.requirements }))
  return { ...manifest, manifestHash: digest(JSON.stringify([manifest.manifestHash, environment.revision])) }
}

/** A lock can verify local state offline. An installation always needs a live policy decision. */
export async function managedProject(catalog: Catalog, source: ReturnType<typeof parseManifest>, original: string | undefined,
  offline: boolean, preview: boolean) {
  const org = source.organization
  if (!org) return { manifest: source }
  if (source.ordered.length) invalid('Managed resources come from organization profiles. Use a personal profile for additions')
  if (offline) {
    if (!preview) invalid('Managed setup requires online authorization')
    const environment = lockedEnvironment(original)
    return { manifest: effectiveManifest(source, environment), environment, policy: { organization: org, verified: false } }
  }
  const data = await resolveEnvironment(catalog, org)
  const blocked = data.resources.filter(s => !s.allowed)
  if (blocked.length) {
    throw new CliError('Organization policy blocked this plan', EXIT.auth, {
      blocked: blocked.map(s => ({ id: s.rule.id, source: s.source, origin: s.origin,
        reason: data.deniedCoordinates.includes(s.source) ? 'denied' : 'approval-required' }))
    })
  }
  const environment = {
    revision: digest(JSON.stringify(data)),
    requirements: data.resources.map(s => item.parse(Object.fromEntries(
      Object.entries(s.rule).filter(([key]) => !['mandatory', 'approvalRequired', 'denied'].includes(key)))))
  }
  const policy = { organization: org, verified: true, revision: environment.revision,
    resources: data.resources.map(s => ({ id: s.rule.id, origin: s.origin, mandatory: s.rule.mandatory, approvalRequired: s.approvalRequired })) }
  return { manifest: effectiveManifest(source, environment), environment, policy }
}
