import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AstronhubCliInstallDialog } from '@/features/astronhub-cli/install-dialog'
import { MarketBanner } from '@/shared/components/market-banner'
import { CatalogStatus, MarketSearch, TypeFilter } from '@/features/catalog-search/market-controls'
import { MarketItem } from '@/features/catalog-search/market-item'
import { useCapabilityCatalog, type CapabilityType } from '@/features/catalog-search/use-capability-catalog'
import { normalizeSearchQuery } from '@/shared/lib/search-query'
import { LandingQuickStartSection } from '@/shared/components/landing-quick-start'

export function LandingPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const catalog = useCapabilityCatalog('ALL', '', 0)
  function search(type: CapabilityType) {
    void navigate({ to: '/catalog', search: { type: type === 'ALL' ? undefined : type, q: normalizeSearchQuery(query) || undefined, page: 0 } })
  }
  return (
    <div className="market-container space-y-6 py-6 sm:py-8">
      <section className="market-hero relative overflow-hidden rounded-lg border px-4 py-8 sm:px-10 md:py-10">
        <MarketBanner/>
        <div className="relative space-y-6 md:w-[56%]">
          <h1 className="text-[28px] font-semibold leading-9">{t('market.title')}</h1>
          <MarketSearch value={query} onChange={setQuery} onSubmit={() => search('ALL')}/>
        </div>
      </section>
      <TypeFilter type="ALL" onChange={search}/>
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold leading-7">{t('market.recent')}</h2>
          <Link className="flex items-center gap-1 text-sm text-primary hover:underline" to="/catalog" search={{ page: 0 }}>
            {t('home.viewAll')}
          </Link>
        </div>
        {catalog.data?.items.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {catalog.data.items.slice(0, 8).map(item => <MarketItem key={item.coordinate} item={item}/>)}
          </div>
        ) : <CatalogStatus loading={catalog.isLoading} failed={catalog.isError} retry={() => void catalog.refetch()}/>}
      </section>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-6 text-sm">
        <Link className="font-medium text-primary hover:underline" to="/dashboard/publish">{t('publication.new')}</Link>
        <AstronhubCliInstallDialog/>
      </div>
      <LandingQuickStartSection/>
    </div>
  )
}
