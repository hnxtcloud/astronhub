import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import type { Catalog } from './catalog'
import { organization } from './manifest'
import { environmentCommand, type EnvironmentOptions } from './environment'

export type OrganizationOptions = EnvironmentOptions & {
  role?: string; membership?: string; binding?: string; slug?: string; name?: string; dryRun?: boolean
}

function usage(message: string): never { throw new CliError(message, EXIT.usage) }

function identifier(value: string | undefined, flag: string) {
  if (!value || typeof value !== 'string' || value.length > 128 || value.trim() !== value || /\p{Cc}/u.test(value)) {
    usage('Expected a valid --' + flag + ' value')
  }
  return value
}

export async function organizationCommand(catalog: Catalog, action: string, options: OrganizationOptions) {
  if (action === 'list') return environmentCommand(catalog, action, options)
  const base = 'cli/organizations'
  async function submit(path: string, body: object) {
    if (options.dryRun) return { ok: true, dryRun: true, action, org: options.org, body }
    if (options.yes !== true) usage('Preview this organization change with --dry-run and confirm with --yes')
    return { ok: true, data: await catalog.data(path, 'POST', body) }
  }
  if (action === 'create') {
    const slug = identifier(options.slug, 'slug')
    const displayName = identifier(options.name, 'name')
    const initialOwnerUserId = identifier(options.user, 'user')
    if (options.org || !/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,63}$/.test(slug)) usage('Use --slug with 2–64 lowercase letters, digits or hyphens')
    return submit(base, { slug, displayName, initialOwnerUserId })
  }
  const parsed = organization.safeParse({ id: options.org })
  if (!parsed.success) usage('Expected --org ID')
  const prefix = base + '/' + parsed.data.id
  if (action === 'member' || action === 'roles') {
    const target = encodeURIComponent(identifier(options.user, 'user'))
    return { ok: true, data: await catalog.data(prefix + (action === 'member' ? '/members' : '/roles') + '?userId=' + target) }
  }
  if (['add', 'suspend', 'reactivate'].includes(action)) {
    const target = action === 'add' ? identifier(options.user, 'user') : identifier(options.membership, 'membership')
    return submit(prefix + '/members', { action: action.toUpperCase(), target })
  }
  if (action === 'grant') {
    const role = identifier(options.role, 'role').toUpperCase()
    if (!['ORG_OWNER', 'MEMBER_ADMIN', 'ORG_AUDITOR', 'IDENTITY_ADMIN', 'LOGIN_SECRET_ADMIN'].includes(role)) {
      usage('Expected an organization administration role')
    }
    return submit(prefix + '/roles', { userId: identifier(options.user, 'user'), role })
  }
  if (action === 'revoke-role') return submit(prefix + '/roles', { bindingId: identifier(options.binding, 'binding') })
  usage('Expected org list, create, member, roles, add, suspend, reactivate, grant or revoke-role')
}
