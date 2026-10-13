import { useQuery } from '@tanstack/react-query'
import { softwareApi } from '@/api/client'


export function useNodeCapabilities() {
  const query = useQuery({ queryKey: ['software', 'service-nodes'], queryFn: () => softwareApi.serviceNodes(), refetchInterval: 5000 })
  const nodes = query.data ?? []
  const known = !query.isError && nodes.length > 0 && nodes.every(node => node.online === true && node.capabilityKnown === true && typeof node.requestBodyLimitBytes === 'number' && node.requestBodyLimitBytes > 0)
  return { commonRequestBodyLimitBytes: known ? Math.min(...nodes.map(node => Number(node.requestBodyLimitBytes))) : undefined }
}
