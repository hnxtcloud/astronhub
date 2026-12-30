import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { cn } from '@/shared/lib/utils'
import { filters, listingState, type useManagementDirectory } from './use-management-directory'

export function ManagementDirectory({ directory }: { directory: ReturnType<typeof useManagementDirectory> }) {
  const { t } = useTranslation()
  const { type, query, currentId, items, page, totalPages, pendingOnly, filtered } = directory
  const prefix = type === 'MCP' ? 'mcpManagement' : 'pluginManagement'
  return <aside className="min-w-0 overflow-hidden rounded-lg border bg-card">
    <div className="space-y-3 border-b p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t(type === 'MCP' ? 'management.services' : 'pluginManagement.projects')}
          {query.isSuccess && <span className="ml-2 text-sm font-normal text-muted-foreground">{directory.total}</span>}
        </h2>
        {directory.reviewer && <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
          <input className="size-4 accent-primary" type="checkbox" checked={pendingOnly}
            onChange={e => directory.changePending(e.target.checked)} />{t(`${prefix}.pendingOnly`)}
        </label>}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input className="pl-9" type="search" aria-label={t('management.search')} placeholder={t('management.search')}
          value={directory.search} onChange={e => directory.changeSearch(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t('management.status')} className="h-[var(--xt-input-height)] min-w-0 flex-1 rounded-sm border border-input bg-card px-2 text-sm"
          value={directory.status} onChange={e => directory.changeStatus(e.target.value)}>
          {filters.map(value => <option value={value} key={value}>{t(`management.${value}`)}</option>)}
        </select>
        {(filtered || pendingOnly) && <Button size="sm" variant="ghost" onClick={directory.clearFilters}>{t('market.clear')}</Button>}
      </div>
    </div>
    {query.isLoading && <p className="p-4" role="status">{t('common.loading')}</p>}
    {query.error && <div className="space-y-2 p-4 text-sm">
      <p role="alert" className="text-destructive">{query.error.message}</p>
      <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t('market.retry')}</Button>
    </div>}
    <ul className="max-h-56 divide-y overflow-y-auto lg:max-h-[52vh]">{items.map(item => {
      const state = listingState(item)
      const review = pendingOnly || ('pendingReview' in item && item.pendingReview)
      return <li key={item.id}>
        <button type="button" aria-current={currentId === item.id ? 'true' : undefined} onClick={() => directory.select(item.id)}
          className="flex w-full items-center gap-3 border-l-[3px] border-transparent py-3 pl-3 pr-2 text-left hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=true]:border-primary aria-[current=true]:bg-secondary">
          <ApplicationIcon type={type} slug={item.slug} size="row" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{item.displayName}</span>
            <span className="block text-xs text-muted-foreground">@{item.namespace}/{item.slug}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span className={cn('rounded bg-muted px-1.5 py-0.5', state === 'published' && 'bg-primary/10 text-primary')}>{t(`management.${state}`)}</span>
              {review ? t(`${prefix}.status.PENDING_REVIEW`) : t(`${prefix}.visibilityValues.${item.visibility}`)}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
    })}</ul>
    {query.isSuccess && !items.length && <p className="p-4 text-sm text-muted-foreground" role="status">
      {t(filtered || page > 0 ? 'management.noMatches' : pendingOnly ? 'management.noPending' : `${prefix}.empty`)}
    </p>}
    {(totalPages > 1 || page > 0) && <nav aria-label={t('pagination.label')} className="flex items-center justify-between gap-2 border-t p-2 text-sm">
      <Button size="icon" variant="outline" aria-label={t('pagination.prev')} disabled={!page} onClick={() => directory.changePage(page - 1)}>
        <ChevronLeft className="size-4" aria-hidden="true" />
      </Button>
      <span className="tabular-nums" aria-live="polite">{page + 1} / {Math.max(page + 1, totalPages)}</span>
      <Button size="icon" variant="outline" aria-label={t('pagination.next')} disabled={page + 1 >= totalPages} onClick={() => directory.changePage(page + 1)}>
        <ChevronRight className="size-4" aria-hidden="true" />
      </Button>
    </nav>}
  </aside>
}
