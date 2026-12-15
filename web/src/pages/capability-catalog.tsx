import { useEffect, useState } from 'react'
import { LayoutGrid, List } from 'lucide-react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth/use-auth'
import { catalogPath } from '@/features/catalog-search/catalog-path'
import { withBasePath } from '@/shared/lib/base-path'
import { MarketItem } from '@/features/catalog-search/market-item'
import { CatalogResult } from '@/features/catalog-search/catalog-result'
import { CatalogStatus, MarketSearch, TypeFilter } from '@/features/catalog-search/market-controls'
import { useCapabilityCatalog, type CapabilityType } from '@/features/catalog-search/use-capability-catalog'
import { Pagination } from '@/shared/components/pagination'
import { normalizeSearchQuery } from '@/shared/lib/search-query'
import { XtLoading, XtLoadError } from '@/shared/components/xt-feedback'

const validTypes: CapabilityType[] = ['ALL', 'SKILL', 'PLUGIN', 'MCP', 'SOFTWARE']

function CapabilityCatalogPage({ initialType = 'ALL' }: { initialType?: CapabilityType }) {
  const { t } = useTranslation()
  const auth = useAuth()
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const searchType = validTypes.includes(search.type as CapabilityType) ? search.type as CapabilityType : initialType
  const [grid, setGrid] = useState(search.view === 'grid')
  const [type, setType] = useState<CapabilityType>(searchType)
  const [query, setQuery] = useState(search.q ?? '')
  const [page, setPage] = useState(Number(search.page) || 0)
  const { data, isLoading, isError, refetch } = useCapabilityCatalog(type, query, page)
  const guestSoftwareSearch = type === 'SOFTWARE' && !auth.isAuthenticated
  useEffect(() => {
    setGrid(search.view === 'grid')
    setType(searchType)
    setQuery(search.q ?? '')
    setPage(Number(search.page) || 0)
  }, [searchType, search.q, search.page, search.view])
  function update(nextType: CapabilityType, nextQuery: string, nextPage = 0, replace = false, nextGrid = grid) {
    setGrid(nextGrid)
    setType(nextType)
    setQuery(nextQuery)
    setPage(nextPage)
    void navigate({ to: '/catalog', replace, search: { type: nextType, q: nextQuery || undefined, page: nextPage, view: nextGrid ? 'grid' : undefined } })
  }

  const returnTo = catalogPath(type, query, page) + (grid ? '&view=grid' : '')
  const filtered = Boolean(query || type !== 'ALL')
  return (
    <div className="xt-content space-y-5 py-6 sm:py-8">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <h1 className="text-2xl font-semibold text-foreground">{t('catalog.title')}</h1>
        <MarketSearch value={query} onChange={value => update(type, value, 0, true)} onSubmit={() => update(type, normalizeSearchQuery(query))}/>
      </div>
      <TypeFilter type={type} onChange={next => update(next, query)}/>
      {((type === 'SOFTWARE' && !guestSoftwareSearch) || type === 'SKILL') && (
        <a className="inline-block text-sm text-primary hover:underline"
          href={withBasePath(type === 'SOFTWARE' ? '/software' : '/search') + '?q=' + encodeURIComponent(query)}>
          {t(type === 'SOFTWARE' ? 'nav.software' : 'nav.home')} · {t('market.filters')}
        </a>
      )}
      {data?.items.length ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm text-muted-foreground" aria-live="polite">{t('market.total', { count: data.total })}</h2>
            {filtered && <button className="min-h-8 text-sm text-primary hover:underline" onClick={() => update('ALL', '')}>{t('market.clear')}</button>}
            <div role="group" aria-label={t('market.view')} className="ml-auto flex rounded-lg border bg-card p-1">
              {[List, LayoutGrid].map((Icon, index) => {
                const isGrid = index === 1
                const label = t(isGrid ? 'market.grid' : 'market.list')
                return (
                  <button key={label} aria-pressed={isGrid === grid} aria-label={label} title={label}
                    className="rounded p-2 text-muted-foreground hover:text-primary aria-pressed:bg-secondary aria-pressed:text-primary"
                    onClick={() => update(type, query, page, true, isGrid)}>
                    <Icon size={16} aria-hidden/>
                  </button>
                )
              })}
            </div>
          </div>
          {grid ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {data.items.map(item => <MarketItem key={item.coordinate} item={item} returnTo={returnTo}/>)}
            </div>
          ) : (
            <div className="xt-module divide-y overflow-hidden">
              {data.items.map(item => <CatalogResult key={item.coordinate} item={item} returnTo={returnTo}/>)}
            </div>
          )}
          {data.total > 40 && (
            <Pagination className="xt-pagination border-t px-4"
              page={page} totalPages={Math.ceil(data.total / 40)} onPageChange={value => update(type, query, value)} />
          )}
        </section>
      ) : (
        <div className="xt-module">
          {isLoading ? <XtLoading>{t('catalog.loading')}</XtLoading> : isError ? (
            <XtLoadError retryLabel={t('market.retry')} onRetry={() => void refetch()}>{t('catalog.error')}</XtLoadError>
          ) : (
            <CatalogStatus loading={false} failed={false} retry={() => void refetch()} reset={filtered ? () => update('ALL', '') : undefined} />
          )}
        </div>
      )}
      {guestSoftwareSearch && !auth.isLoading && !isError && (
        <a className="inline-block text-sm text-primary hover:underline"
          href={withBasePath('/login') + '?returnTo=' + encodeURIComponent(returnTo)}>
          {t('market.signInSoftware')}
        </a>
      )}
    </div>
  )
}

export function CatalogPage() { return <CapabilityCatalogPage /> }
export function PluginCatalogPage() { return <CapabilityCatalogPage initialType="PLUGIN" /> }
export function McpCatalogPage() { return <CapabilityCatalogPage initialType="MCP" /> }
