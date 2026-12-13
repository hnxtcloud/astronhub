import type { components } from '../../../web/src/api/generated/schema'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { type Catalog, type CatalogOptions, parseResource } from './catalog'
import { invalid, organization } from './manifest'

type Schema = components['schemas']
type Change = Schema['EnvironmentAccessRequest'] | Schema['EnvironmentAccessDecision'] | Schema['EnvironmentAccessDelegation']

export type AccessOptions = CatalogOptions & {
  org?: string; operation?: string; expiresAt?: string; reason?: string; user?: string
  scope?: string; page?: number; limit?: number; yes?: boolean; dryRun?: boolean
}

// CAC coerces numeric-looking values, losing leading zeroes and precision on external IDs.
export function accessOptions<T extends AccessOptions & { key?: string; projectKey?: string; slug?: string; name?: string }>(options: T, args: string[]): T {
  const restored = { ...options }
  for (const key of ['org', 'user', 'reason', 'key', 'projectKey', 'slug', 'name'] as const) {
    if (typeof options[key] !== 'number') continue
    const name = key === 'projectKey' ? '--project-key' : '--' + key
    const index = args.findIndex(arg => arg === name || arg.startsWith(name + '='))
    if (index < 0) continue
    const value = args[index] === name ? args[index + 1] : args[index]!.slice(name.length + 1)
    if (value !== undefined) restored[key] = value
  }
  return restored
}

function usage(message: string): never { throw new CliError(message, EXIT.usage) }

function expiration(value: string | undefined) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
      || !(Date.parse(value) > Date.now())) {
    usage('Expected a future --expires-at timestamp with a time zone')
  }
  return value
}

function coordinate(value: string) {
  const resource = parseResource(value)
  if (resource.coordinate !== value || resource.namespace.length > 64 || resource.slug.length > 128) {
    usage('Use an exact, unversioned coordinate such as skill:@team/demo or software:node')
  }
  return value
}

export async function accessCommand(catalog: Catalog, action: string, target: string | undefined, options: AccessOptions) {
  const org = organization.safeParse({ id: options.org })
  if (!org.success) usage('Expected --org ID')
  const base = 'cli/organizations/' + org.data.id + '/access'
  const requests = base + '/requests'
  const operation = options.operation ?? 'install'
  if (operation !== 'install') usage('Only the install operation is supported')
  if (action === 'list') {
    const scope = options.scope ?? 'mine'
    const page = Number(options.page ?? 0)
    const size = Number(options.limit ?? 20)
    if (target || !['mine', 'pending', 'all'].includes(scope) || !Number.isSafeInteger(page)
        || page < 0 || !Number.isSafeInteger(size) || size < 1 || size > 100 || page * size > 2147483647) {
      usage('Use access list [--scope mine|pending|all] [--page N] [--limit 1-100]')
    }
    const query = new URLSearchParams({ scope, page: String(page), size: String(size) })
    const result = await catalog.data<Schema['PageResponseEnvironmentAccessView']>(requests + '?' + query)
    if (!Array.isArray(result.items) || result.items.some(entry => entry.organizationId !== org.data.id)) {
      invalid('Invalid organization access list')
    }
    return { ok: true, ...result }
  }
  if (!target) usage('Expected a resource coordinate or request ID')
  if (action === 'check') {
    const query = new URLSearchParams({ coordinate: coordinate(target), operation })
    const result = await catalog.data<Schema['EnvironmentAccessCheck']>(base + '/check?' + query)
    if (typeof result.allowed !== 'boolean') invalid('Invalid organization access check')
    return { ok: true, coordinate: target, operation, allowed: result.allowed }
  }
  if (action !== 'request' && !/^[a-zA-Z0-9_-]{1,64}$/.test(target)) usage('Invalid request ID')
  const path = requests + '/' + target
  if (action === 'status') {
    const entry = await catalog.data<Schema['EnvironmentAccessView']>(path)
    if (entry.organizationId !== org.data.id || entry.id !== target) invalid('Mismatched access request')
    return { ok: true, ...entry }
  }
  if (!['request', 'approve', 'reject', 'delegate', 'revoke'].includes(action)) {
    usage('Use access request, list, status, check, approve, reject, delegate or revoke')
  }
  if ((options.user !== undefined && action !== 'delegate') ||
      (options.expiresAt !== undefined && action !== 'request' && action !== 'delegate')) {
    usage('Use --user only for delegation and --expires-at only for a request or delegation')
  }
  const reason = options.reason
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500 || /\p{Cc}/u.test(reason)) {
    usage('Expected --reason with 1-500 characters and no control characters')
  }
  let change: Change = { reason }
  if (action === 'request') {
    change = { reason, coordinate: coordinate(target), operation, expiresAt: expiration(options.expiresAt) }
  } else if (action === 'delegate') {
    const userId = options.user
    if (typeof userId !== 'string' || !userId || userId.trim() !== userId || userId.length > 128 || /\p{Cc}/u.test(userId)) {
      usage('Expected --user with the delegate’s user ID')
    }
    change = { userId, reason, expiresAt: expiration(options.expiresAt) }
  }
  if (options.dryRun) return { ok: true, dryRun: true, org: org.data.id, action, target, change }
  if (options.yes !== true) usage('Preview access changes with --dry-run and confirm with --yes')
  const entry = await catalog.data<Schema['EnvironmentAccessView']>(
    action === 'request' ? requests : path + '/' + action, 'POST', change)
  if (entry.organizationId !== org.data.id || !entry.id || (action === 'request' ? entry.coordinate !== target
    : action === 'delegate' ? entry.parentId !== target || entry.userId !== options.user : entry.id !== target)) {
    invalid('Mismatched access request')
  }
  return { ok: true, ...entry }
}
