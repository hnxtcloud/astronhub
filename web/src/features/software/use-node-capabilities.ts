import { useQuery } from '@tanstack/react-query'
import { softwareApi } from '@/api/client'

const record = (value: unknown): Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export function useNodeCapabilities() {
  const query = useQuery({ queryKey: ['software', 'service-nodes'], queryFn: () => softwareApi.serviceNodes(), refetchInterval: 5000 })
  const nodes = Array.isArray(query.data) ? query.data.map(record) : []
  const known = !query.isError && nodes.length > 0 && nodes.every(node => node.online === true && node.capabilityKnown === true && typeof node.requestBodyLimitBytes === 'number' && node.requestBodyLimitBytes > 0)
  return { commonRequestBodyLimitBytes: known ? Math.min(...nodes.map(node => Number(node.requestBodyLimitBytes))) : undefined }
}
