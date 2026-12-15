import { ChevronRight, Box } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Branch, Application, SettingTwo, Shield, Terminal, People } from '@icon-park/react'
import { useTranslation } from 'react-i18next'
import { AstronhubCliInstallDialog } from '@/features/astronhub-cli/install-dialog'
import { SkillCard } from '@/features/skill/skill-card'
import { XtLoading, XtLoadError } from '@/shared/components/xt-feedback'
import { useSearchSkills } from '@/shared/hooks/use-skill-queries'
import { MarketBanner } from '@/shared/components/market-banner'
import { CatalogStatus, MarketSearch, TypeFilter } from '@/features/catalog-search/market-controls'
import { MarketItem } from '@/features/catalog-search/market-item'
import { useCapabilityCatalog, type CapabilityType } from '@/features/catalog-search/use-capability-catalog'
import { normalizeSearchQuery } from '@/shared/lib/search-query'
import { LandingQuickStartSection } from '@/shared/components/landing-quick-start'

const recommendationQueryMeta = { skipGlobalErrorHandler: true }

export function LandingPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const catalog = useCapabilityCatalog('ALL', '', 0)
  const popularSkills = useSearchSkills({ sort: 'downloads', size: 6 }, true, recommendationQueryMeta)
  const latestSkills = useSearchSkills({ sort: 'newest', size: 6 }, true, recommendationQueryMeta)

  const handleSkillClick = (namespace: string, slug: string) => {
    navigate({ to: `/space/${namespace}/${encodeURIComponent(slug)}` })
  }

  function search(type: CapabilityType, term = query) {
    void navigate({ to: '/catalog', search: { type: type === 'ALL' ? undefined : type, q: normalizeSearchQuery(term) || undefined, page: 0 } })
  }
  const features = [
    { icon: Shield, title: t('landing.features.secure.title'), description: t('landing.features.secure.description') },
    { icon: People, title: t('landing.features.community.title'), description: t('landing.features.community.description') },
    { icon: Application, title: t('landing.features.integration.title'), description: t('landing.features.integration.description') },
    { icon: Branch, title: t('landing.features.versionControl.title'), description: t('landing.features.versionControl.description') },
    { icon: Terminal, title: t('landing.features.cli.title'), description: t('landing.features.cli.description') },
    { icon: SettingTwo, title: t('landing.features.governance.title'), description: t('landing.features.governance.description') },
  ]

  const skillSection = (
    title: string,
    sort: 'downloads' | 'newest',
    { data, isLoading, isError, refetch }: typeof popularSkills,
  ) => (
    <section className="xt-module overflow-hidden lg:col-span-12">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/search"
            search={{ q: '', sort, page: 0, starredOnly: false }}
            className="xt-button-text inline-flex items-center px-2 text-sm"
          >
            {t('home.viewAll')}
          </Link>
        </div>
      </div>
      {isLoading && <XtLoading>{t('common.loading')}</XtLoading>}
      {isError && (
        <XtLoadError retryLabel={t('landing.recommendations.retry')} onRetry={() => void refetch()}>
          {t('landing.recommendations.error')}
        </XtLoadError>
      )}
      {data && (data.items.length > 0 ? (
        <div className="grid grid-cols-1">
          {data.items.map((skill) => (
            <SkillCard key={skill.id} skill={skill} variant="landing" onClick={() => handleSkillClick(skill.namespace, skill.slug)} />
          ))}
        </div>
      ) : !isError && (
        <p className="px-4 py-4 text-sm text-muted-foreground">{t('landing.recommendations.empty')}</p>
      ))}
    </section>
  )

  return (
    <div className="xt-content space-y-6 py-5 sm:space-y-7 sm:py-7">
      <section className="market-hero relative overflow-hidden rounded-2xl border px-5 py-6 sm:px-10 sm:py-8">
        <MarketBanner/>
        <div className="relative md:w-[56%]">
          <h1 className="text-[28px] leading-9 tracking-tight sm:text-4xl">{t('market.title')}</h1>
          <p className="mb-5 mt-2 text-sm text-muted-foreground sm:text-base">{t('landing.hero.subtitle')}</p>
          <MarketSearch value={query} onChange={setQuery} onSubmit={() => search('ALL')}/>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="text-muted-foreground">{t('market.explore')}</span>
            {['code', 'data', 'docs'].map(task => (
              <button key={task} className="min-h-7 font-medium text-primary underline-offset-4 hover:underline"
                onClick={() => search('ALL', t('market.' + task))}>
                {t('market.' + task)}
              </button>
            ))}
          </div>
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
      <div className="flex flex-wrap items-center gap-5 rounded-xl border bg-card px-5 py-4 text-sm">
        <Link className="inline-flex items-center gap-2 font-medium text-primary hover:underline" to="/suites">
          <Box size={18} aria-hidden/>{t('market.suites')}<ChevronRight size={14} aria-hidden/>
        </Link>
        <Link className="mr-auto font-medium text-primary hover:underline" to="/dashboard/publish">{t('publication.new')}</Link>
        <AstronhubCliInstallDialog/>
      </div>
      <div className="xt-desktop-grid grid items-start gap-4">
        {skillSection(t('home.popularTitle'), 'downloads', popularSkills)}
        {skillSection(t('home.latestTitle'), 'newest', latestSkills)}
      </div>
      <LandingQuickStartSection />
      <section className="pb-6">
        <div className="xt-module">
          <details className="p-4">
            <summary className="xt-section-title cursor-pointer font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('landing.whySkillHub.title')}</summary>
            <div className="mt-4 grid grid-cols-1 border-t border-border md:grid-cols-2">
              {features.map((feature, index) => {
                const Icon = feature.icon
                return (
                  <div
                    key={feature.title}
                    className={`grid grid-cols-[2rem_1fr] gap-4 border-border py-4 md:px-4 ${index > 1 ? 'border-t' : ''} ${index % 2 === 1 ? 'md:border-l' : ''}`}
                  >
                    <Icon size={24} className="inline-flex text-primary" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">{feature.title}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">{feature.description}</p>
                    </div>
                  </div>
                )
              })}
            </div>
          </details>
        </div>
      </section>
    </div>
  )
}
