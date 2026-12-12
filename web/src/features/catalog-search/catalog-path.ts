import type { CapabilityType } from './use-capability-catalog'

export function catalogPath(type: CapabilityType, q: string, page: number) {
  const params = new URLSearchParams({ type, page: String(page) })
  if (q) params.set('q', q)
  return '/catalog?' + params.toString()
}

/** Only return to a local market route, including when a detail URL is shared. */
export function catalogReturnPath(fallback: string) {
  if (typeof window === 'undefined') return fallback
  const target = new URLSearchParams(window.location.search).get('returnTo')
  return target === '/' || target?.startsWith('/catalog?') || target?.startsWith('/software?') ? target : fallback
}
