import { ensureCsrfHeaders, fetchJson, getCsrfHeaders, namespaceApi } from '@/api/client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components, paths } from '@/api/generated/schema'

// Springdoc marks response fields optional; strengthen the fields always populated by the query.
type RequiredGenerated<T, Optional extends keyof T = never> = Required<Omit<T, Optional>> & Pick<T, Optional>
export type McpVariable = RequiredGenerated<components['schemas']['McpVariableView']>
export type McpProfile = Omit<RequiredGenerated<components['schemas']['McpProfileView']>, 'variables'> & {
  variables: McpVariable[]
}
export type McpReview = RequiredGenerated<components['schemas']['McpReviewDecisionView']>
type McpRevision = Omit<RequiredGenerated<components['schemas']['McpRevisionView'],
  'description' | 'localCuration' | 'publishedAt' | 'localPackage'>, 'profiles' | 'reviews'> & {
  profiles: McpProfile[]
  reviews: McpReview[]
}
export type McpEntry = Omit<RequiredGenerated<components['schemas']['McpEntryView'],
  'summary' | 'latestRevisionId'>, 'revisions'> & { revisions: McpRevision[] }
export type McpEntryInput = components['schemas']['McpEntryCreateRequest']
export type McpCommandBody = components['schemas']['McpEntryUpdateRequest']
  | components['schemas']['McpRevisionCreateRequest']
  | components['schemas']['McpRevisionUpdateRequest']
  | components['schemas']['McpReviewRequest']
  | components['schemas']['McpRejectRequest']
  | components['schemas']['McpGovernanceRequest']
export type McpEntryPage = Omit<RequiredGenerated<components['schemas']['PageResponseMcpEntryView']>,
  'items'> & { items: McpEntry[] }
const base = '/api/v1/mcp-management'

export function useMcpEntry(id: number | null) {
  return useQuery({ queryKey: ['mcp-management', 'entry', id], enabled: id !== null,
    queryFn: () => fetchJson<McpEntry>(`${base}/entries/${id}`) })
}
export function useMcpNamespaces() {
  return useQuery({ queryKey: ['mcp-management', 'namespaces'], queryFn: namespaceApi.listMine })
}

type McpRevisionInput = components['schemas']['McpRevisionCreateRequest']
export type LocalPackage = components['schemas']['McpLocalPackage']
export type PackageUpload = { files: File[]; entrypoint: string }
type PackageSubmission = PackageUpload & {
  entryId?: number
  entry?: Pick<McpEntryInput, 'namespaceId' | 'slug' | 'displayName' | 'visibility'>
}

async function uploadPackage<T>(path: string, input: PackageSubmission) {
  const body = new FormData()
  for (const file of input.files) body.append('files', file)
  if (input.entrypoint.trim()) body.append('entrypoint', input.entrypoint.trim())
  if (input.entryId) body.append('entryId', String(input.entryId))
  for (const [key, value] of Object.entries(input.entry ?? {})) body.append(key, String(value))
  return fetchJson<T>(base + path, { method: 'POST', headers: await ensureCsrfHeaders(), body, timeoutMs: 180000 })
}

export function useInspectMcpPackage() {
  return useMutation({ mutationFn: (input: PackageUpload) => uploadPackage<LocalPackage>('/packages/inspect', input) })
}

type McpSubmission = PackageSubmission | { entry: McpEntryInput } | { entryId: number; revision: McpRevisionInput }
const submitQuery = { submitForReview: true } satisfies NonNullable<
  paths['/api/v1/mcp-management/entries']['post']['parameters']['query']>
const submitSearch = new URLSearchParams({ submitForReview: String(submitQuery.submitForReview) })

export function useSubmitMcpPublication() {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: async (submission: McpSubmission) => {
      if ('files' in submission) return (await uploadPackage<McpEntry>('/packages', submission)).id
      const headers = await ensureCsrfHeaders({ 'Content-Type': 'application/json' })
      const options = { method: 'POST', headers }
      if ('entry' in submission) {
        const entry = await fetchJson<McpEntry>(`${base}/entries?${submitSearch}`, {
          ...options, body: JSON.stringify(submission.entry),
        })
        return entry.id
      }
      await fetchJson<McpRevision>(`${base}/entries/${submission.entryId}/revisions?${submitSearch}`, {
        ...options, body: JSON.stringify(submission.revision),
      })
      return submission.entryId
    },
    onSuccess: () => {
      void queries.invalidateQueries({ queryKey: ['mcp-management'] })
      void queries.invalidateQueries({ queryKey: ['publications', 'content'] })
    },
  })
}
export function useCreateMcpEntry(onCreated: (id: number) => void) {
  const queries = useQueryClient()
  return useMutation({ mutationFn: (input: McpEntryInput) => fetchJson<McpEntry>(`${base}/entries`, {
    method: 'POST', headers: getCsrfHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(input),
  }), onSuccess: (entry) => {
    onCreated(entry.id)
    void queries.invalidateQueries({ queryKey: ['mcp-management'] })
    void queries.invalidateQueries({ queryKey: ['publications', 'content'] })
  } })
}
export function useMcpCommand() {
  const queries = useQueryClient()
  return useMutation({ mutationFn: (command: { path: string; method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: McpCommandBody }) =>
    fetchJson<McpEntry | McpRevision>(`${base}${command.path}`, { method: command.method ?? 'POST',
      headers: getCsrfHeaders({ 'Content-Type': 'application/json' }),
      body: command.body === undefined ? undefined : JSON.stringify(command.body),
    }), onSuccess: () => Promise.all([
      queries.invalidateQueries({ queryKey: ['mcp-management'] }),
      queries.invalidateQueries({ queryKey: ['publications', 'content'] }),
      queries.invalidateQueries({ queryKey: ['capability-catalog'] }),
      queries.invalidateQueries({ queryKey: ['mcp-server-detail'] }),
    ]) })
}
