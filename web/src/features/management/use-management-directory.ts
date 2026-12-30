import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchJson } from '@/api/client'
import type { McpEntryPage } from '@/features/mcp/mcp-management-api'
import type { PluginProjectPage } from '@/features/plugin/plugin-api'

const directories = {
  PLUGIN: { scope: 'plugin-management', resource: 'projects', param: 'projectId' },
  MCP: { scope: 'mcp-management', resource: 'entries', param: 'entryId' },
}
export const filters = ['all', 'published', 'unpublished', 'hidden', 'archived'] as const
type Filter = typeof filters[number]
type Item = (McpEntryPage | PluginProjectPage)['items'][number]
const pageSize = 20

export function listingState(item: Item) {
  if (item.status === 'ARCHIVED') return 'archived'
  if (item.hidden) return 'hidden'
  return ('latestRevisionId' in item && item.latestRevisionId) || ('latestReleaseId' in item && item.latestReleaseId)
    ? 'published' : 'unpublished'
}

export function useManagementDirectory(type: keyof typeof directories, reviewer: boolean) {
  const { scope, resource, param } = directories[type]
  const [selected, setSelected] = useState<number | null>(() => {
    const value = typeof window === 'undefined' ? 0 : Number(new URLSearchParams(window.location.search).get(param))
    return Number.isSafeInteger(value) && value > 0 ? value : null
  })
  const detail = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(0)
  const [pending, setPending] = useState(false)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<Filter>('all')
  const pendingOnly = reviewer && pending
  const keyword = search.trim().toLowerCase()
  const filtered = Boolean(keyword) || status !== 'all'
  // Both APIs page the authorized list and support only pendingReview server-side.
  // Fetch the complete index only for a filter, reusing it across keystrokes.
  const query = useQuery({
    queryKey: [scope, resource, filtered ? 'index' : page, pendingOnly],
    queryFn: async ({ signal }) => {
      const size = filtered ? 100 : pageSize
      const items = new Map<number, Item>()
      for (let index = filtered ? 0 : page; ; index++) {
        const data = await fetchJson<McpEntryPage | PluginProjectPage>(
          `/api/v1/${scope}/${resource}?page=${index}&size=${size}&pendingReview=${pendingOnly}`, { signal })
        for (const item of data.items) items.set(item.id, item)
        if (!filtered || !data.items.length || (index + 1) * (data.size || size) >= data.total) {
          return { items: Array.from(items.values()), total: data.total }
        }
      }
    },
  })
  const matches = (query.isError ? [] : query.data?.items ?? []).filter(item =>
    (status === 'all' || listingState(item) === status)
    && `${item.displayName} @${item.namespace}/${item.slug}`.toLowerCase().includes(keyword))
  const total = filtered ? matches.length : query.data?.total ?? 0
  const items = filtered ? matches.slice(page * pageSize, (page + 1) * pageSize) : matches
  // A direct link can refer to another page, but filtered views must never show an unrelated editor.
  const currentId = selected && (!(filtered || pendingOnly) || items.some(item => item.id === selected))
    ? selected : items[0]?.id ?? null
  function changePage(next = 0) {
    setSelected(null)
    setPage(next)
  }
  function clearFilters() {
    setSearch('')
    setStatus('all')
    setPending(false)
    changePage()
  }
  function select(id: number) {
    setSelected(id)
    if (window.matchMedia?.('(max-width: 1023px)').matches) {
      detail.current?.focus({ preventScroll: true })
      detail.current?.scrollIntoView({ block: 'start' })
    }
  }
  return {
    type, query, items, currentId, detail, page, changePage, total, totalPages: Math.ceil(total / pageSize),
    reviewer, pendingOnly, search, status, filtered, select, clearFilters,
    created(id: number) { clearFilters(); select(id) },
    changePending(value: boolean) { setPending(value); changePage() },
    changeSearch(value: string) { setSearch(value); changePage() },
    changeStatus(value: string) {
      const next = filters.find(filter => filter === value)
      if (next) { setStatus(next); changePage() }
    },
  }
}
