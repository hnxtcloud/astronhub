import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Blocks, Cable, AlertCircle, LayoutGrid, Monitor, PackageOpen, Search, SearchX, Sparkles } from 'lucide-react'
import { MAX_SEARCH_QUERY_LENGTH } from '@/shared/lib/search-query'
import { cn } from '@/shared/lib/utils'
import type { CapabilityType } from './use-capability-catalog'

const icons = { ALL: LayoutGrid, SOFTWARE: Monitor, SKILL: Sparkles, PLUGIN: Blocks, MCP: Cable }

const narrow = typeof window !== 'undefined' ? window.matchMedia?.('(max-width: 639px)') : undefined
function subscribeWidth(notify: () => void) {
  narrow?.addEventListener('change', notify)
  return () => narrow?.removeEventListener('change', notify)
}

export function MarketSearch({ value, onChange, onSubmit }: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  const { t } = useTranslation()
  const compact = useSyncExternalStore(subscribeWidth, () => narrow?.matches ?? false, () => false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('[aria-modal="true"]')) {
        event.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])
  return (
    <form role="search" onSubmit={event => { event.preventDefault(); onSubmit() }}
      className="market-search flex min-h-12 w-full max-w-2xl items-stretch rounded-xl border bg-card p-1">
      <label className="flex min-w-0 flex-1 items-center gap-2 px-3">
        <Search aria-hidden size={18} className="shrink-0 text-muted-foreground"/>
        <input ref={input} type="search" aria-keyshortcuts="Control+k Meta+k" value={value} onChange={event => onChange(event.target.value)}
          maxLength={MAX_SEARCH_QUERY_LENGTH} placeholder={t(compact ? 'market.searchHint' : 'catalog.searchPlaceholder')}
          aria-label={t('catalog.searchPlaceholder')}
          className="min-w-0 flex-1 bg-transparent text-sm leading-[22px] outline-none placeholder:text-muted-foreground"/>
        {!value && <kbd aria-hidden="true" className="hidden shrink-0 rounded border bg-muted px-1.5 text-xs text-muted-foreground lg:inline">Ctrl K</kbd>}
      </label>
      <button className="xt-button-primary shrink-0 px-4 sm:px-7">
        {t('nav.search')}
      </button>
    </form>
  )
}

export function TypeFilter({ type, onChange }: { type: CapabilityType; onChange: (next: CapabilityType) => void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('catalog.typeLabel')} className="flex flex-wrap gap-x-4 gap-y-1 border-b sm:gap-x-8">
      {(Object.keys(icons) as CapabilityType[]).map(key => {
        const Icon = icons[key]
        return <button key={key} aria-pressed={type === key}
          onClick={() => onChange(key)}
          className={cn('-mb-px flex min-h-11 shrink-0 items-center gap-2 border-b-2 text-sm sm:px-1 hover:text-primary focus-visible:outline-offset-[-3px]',
            type === key ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground')}>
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
  const Icon = failed ? AlertCircle : reset ? SearchX : PackageOpen
  return (
    <div role={failed ? 'alert' : 'status'} className="rounded-xl border bg-card px-4 py-12 text-center text-sm text-muted-foreground">
      {!loading && <Icon aria-hidden className="mx-auto mb-3 text-primary" size={32}/>}
      {t(loading ? 'catalog.loading' : failed ? 'catalog.error' : reset ? 'catalog.empty' : 'market.noApps')}
      {!loading && (failed || reset) && <button className="mx-auto mt-4 block text-primary underline" onClick={failed ? retry : reset}>
        {t(failed ? 'market.retry' : 'market.clear')}
      </button>}
    </div>
  )
}
