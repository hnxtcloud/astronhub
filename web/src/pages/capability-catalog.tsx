import { useEffect, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth/use-auth'
import { catalogPath } from '@/features/catalog-search/catalog-path'
import { withBasePath } from '@/shared/lib/base-path'
import { MarketItem } from '@/features/catalog-search/market-item'
import { CatalogStatus, MarketSearch, TypeFilter } from '@/features/catalog-search/market-controls'
import { useCapabilityCatalog, type CapabilityType } from '@/features/catalog-search/use-capability-catalog'
import { Pagination } from '@/shared/components/pagination'
import { normalizeSearchQuery } from '@/shared/lib/search-query'

function CapabilityCatalogPage({ initialType = 'ALL' }: { initialType?: CapabilityType }) {
  const { t } = useTranslation()
  const auth = useAuth()
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const validTypes: CapabilityType[] = ['ALL', 'SKILL', 'PLUGIN', 'MCP', 'SOFTWARE']
  const searchType = validTypes.includes(search.type as CapabilityType) ? search.type as CapabilityType : initialType
  const [type, setType] = useState<CapabilityType>(searchType)
  const [query, setQuery] = useState(search.q ?? '')
  const [page, setPage] = useState(Number(search.page) || 0)
  const { data, isLoading, isError, refetch } = useCapabilityCatalog(type, query, page)
  const needsLogin = type === 'SOFTWARE' && !auth.isLoading && !auth.isAuthenticated
  useEffect(() => {
    setType(searchType)
    setQuery(search.q ?? '')
    setPage(Number(search.page) || 0)
  }, [searchType, search.q, search.page])
  function update(nextType: CapabilityType, nextQuery: string, nextPage = 0, replace = false) {
    setType(nextType)
    setQuery(nextQuery)
    setPage(nextPage)
    void navigate({ to: '/catalog', replace, search: { type: nextType, q: nextQuery || undefined, page: nextPage } })
  }

  return (
    <div className="market-container space-y-6 py-6 sm:py-8">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <h1 className="text-xl font-semibold leading-7">{t('catalog.title')}</h1>
        <MarketSearch value={query} onChange={value => update(type, value, 0, true)} onSubmit={() => update(type, normalizeSearchQuery(query))}/>
      </div>
      <TypeFilter type={type} onChange={next => update(next, query)}/>
      {!needsLogin && (type === 'SOFTWARE' || type === 'SKILL') && (
        <a className="inline-block text-sm text-primary hover:underline"
          href={withBasePath(type === 'SOFTWARE' ? '/software' : '/search') + '?q=' + encodeURIComponent(query)}>
          {t(type === 'SOFTWARE' ? 'nav.software' : 'nav.home')} · {t('market.filters')}
        </a>
      )}
      {needsLogin ? (
        <div className="rounded-lg border bg-card p-10 text-center text-sm">
          <a className="text-primary hover:underline" href={withBasePath('/login') + '?returnTo=' + encodeURIComponent(catalogPath(type, query, page))}>
            {t('market.signInSoftware')}
          </a>
        </div>
      ) : data?.items.length ? (
        <section className="space-y-4">
          <h2 className="text-sm text-muted-foreground" aria-live="polite">{t('market.total', { count: data.total })}</h2>
          <div className="divide-y overflow-hidden rounded-lg border">
            {data.items.map(item => <MarketItem key={item.coordinate} item={item} compact returnTo={catalogPath(type, query, page)}/>)}
          </div>
          {data.total > 40 && <div className="flex justify-end">
            <Pagination page={page} totalPages={Math.ceil(data.total / 40)} onPageChange={value => update(type, query, value)}/>
          </div>}
        </section>
      ) : <CatalogStatus loading={isLoading} failed={isError} retry={() => void refetch()} reset={() => update('ALL', '')}/>}
    </div>
  )
}

export function CatalogPage() { return <CapabilityCatalogPage /> }
export function PluginCatalogPage() { return <CapabilityCatalogPage initialType="PLUGIN" /> }
export function McpCatalogPage() { return <CapabilityCatalogPage initialType="MCP" /> }
