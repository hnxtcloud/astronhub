import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { digest } from './local-files'

type Identity = { site: string; coordinate: string; path: string; host: string; scope: string }

// Keep object key order, invocation flags and temporary staging paths out of the plan.
export function resourceRevision(current: unknown): string {
  return digest(JSON.stringify(current ?? null, (_, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  }))
}

export function stalePlan(): never {
  throw new CliError('Resource or plan has changed. Preview again before confirming', EXIT.validation,
    { code: 'STALE_PLAN', retryable: true, changed: false, files: [] })
}

/** Call inside the existing resource lock. The digest is a precondition, never an authorization token. */
export function bindResourcePlan(identity: Identity, current: unknown, intent: unknown, expected?: string) {
  const instanceId = resourceRevision(identity)
  const revision = resourceRevision(current)
  const planSha256 = resourceRevision({ instanceId, revision, intent })
  if (expected !== undefined && expected !== planSha256) stalePlan()
  return { instanceId, revision, planSha256 }
}
