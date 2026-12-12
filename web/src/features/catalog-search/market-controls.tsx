import { useTranslation } from 'react-i18next'
import { Blocks, Cable, LayoutGrid, Monitor, Search, Sparkles } from 'lucide-react'
import { MAX_SEARCH_QUERY_LENGTH } from '@/shared/lib/search-query'
import { cn } from '@/shared/lib/utils'
import type { CapabilityType } from './use-capability-catalog'

const icons = { ALL: LayoutGrid, SOFTWARE: Monitor, SKILL: Sparkles, PLUGIN: Blocks, MCP: Cable }

export function MarketSearch({ value, onChange, onSubmit }: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  const { t } = useTranslation()
  return (
    <form role="search" onSubmit={event => { event.preventDefault(); onSubmit() }}
      className="flex h-10 w-full max-w-2xl overflow-hidden rounded border border-primary/50 bg-card shadow-sm focus-within:ring-2 focus-within:ring-ring">
      <label className="flex min-w-0 flex-1 items-center gap-2 px-3">
        <Search aria-hidden size={18} className="shrink-0 text-muted-foreground"/>
        <input type="search" value={value} onChange={event => onChange(event.target.value)}
          maxLength={MAX_SEARCH_QUERY_LENGTH} placeholder={t('catalog.searchPlaceholder')} aria-label={t('catalog.searchPlaceholder')}
          className="min-w-0 flex-1 bg-transparent text-sm leading-[22px] outline-none placeholder:text-muted-foreground"/>
      </label>
      <button className="bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/95 focus-visible:underline sm:px-8">
        {t('nav.search')}
      </button>
    </form>
  )
}

export function TypeFilter({ type, onChange }: { type: CapabilityType; onChange: (next: CapabilityType) => void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('catalog.typeLabel')} className="flex gap-5 overflow-x-auto border-b sm:gap-9">
      {(Object.keys(icons) as CapabilityType[]).map(key => {
        const Icon = icons[key]
        return <button key={key} aria-pressed={type === key}
          onClick={() => onChange(key)}
          className={cn('flex h-11 shrink-0 items-center gap-2 border-b-2 text-sm hover:text-primary focus-visible:outline-offset-[-3px]',
            type === key ? 'border-[var(--xt-brand)] font-semibold text-primary' : 'border-transparent text-muted-foreground')}>
          <Icon aria-hidden size={16} className="hidden sm:block" />
          {t('catalog.types.' + key.toLowerCase())}
        </button>
      })}
    </div>
  )
}

export function CatalogStatus({ loading, failed, retry, reset }: {
  loading: boolean; failed: boolean; retry: () => void; reset?: () => void
}) {
  const { t } = useTranslation()
  return (
    <div role={failed ? 'alert' : 'status'} className="rounded-lg border bg-card p-12 text-center text-sm text-muted-foreground">
      {t(loading ? 'catalog.loading' : failed ? 'catalog.error' : 'catalog.empty')}
      {!loading && (failed || reset) && <button className="mx-auto mt-4 block text-primary underline" onClick={failed ? retry : reset}>
        {t(failed ? 'market.retry' : 'market.clear')}
      </button>}
    </div>
  )
}
