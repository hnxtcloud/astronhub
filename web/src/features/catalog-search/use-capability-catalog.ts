import { useQuery } from '@tanstack/react-query'
import { catalogApi } from '@/api/client'
import { useAuth } from '@/features/auth/use-auth'

export type CapabilityType = 'ALL' | 'SKILL' | 'PLUGIN' | 'MCP' | 'SOFTWARE'

export function useCapabilityCatalog(type: CapabilityType, query: string, page = 0) {
  const { user, isLoading } = useAuth()
  return useQuery({
    queryKey: ['capability-catalog', user?.userId ?? null, type, query, page],
    queryFn: () => catalogApi.search({ type, q: query, page, size: 40 }),
    enabled: !isLoading,
    meta: { skipGlobalErrorHandler: true },
  })
}
