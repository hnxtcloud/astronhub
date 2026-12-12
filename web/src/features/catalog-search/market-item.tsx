import { Blocks, Cable, Copy, Download, Monitor, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CapabilityCatalogItem } from '@/api/types'
import { withBasePath } from '@/shared/lib/base-path'
import { cn } from '@/shared/lib/utils'

type Kind = CapabilityCatalogItem['type']
const symbols = {
  SOFTWARE: [Monitor, 'bg-sky-100 text-sky-800'],
  SKILL: [Sparkles, 'bg-teal-100 text-teal-800'],
  PLUGIN: [Blocks, 'bg-violet-100 text-violet-800'],
  MCP: [Cable, 'bg-orange-100 text-orange-800'],
} as const

export function ApplicationIcon({ type }: { type: Kind }) {
  const [Icon, color] = symbols[type]
  return <span className={cn('grid h-12 w-12 shrink-0 place-items-center rounded-lg', color)}>
    <Icon aria-hidden size={26} strokeWidth={1.9}/>
  </span>
}

function detailPath(item: CapabilityCatalogItem) {
  const slug = encodeURIComponent(item.slug)
  if (item.type === 'SOFTWARE') return '/software/apps/' + slug
  const base = { PLUGIN: 'plugins', MCP: 'mcp-servers', SKILL: 'space' }[item.type]
  return `/${base}/${encodeURIComponent(item.namespace)}/${slug}`
}

export function MarketItem({ item, compact = false, returnTo = '/' }: { item: CapabilityCatalogItem; compact?: boolean; returnTo?: string }) {
  const { t, i18n } = useTranslation()
  const mcp = item.type === 'MCP'
  const Metric = mcp ? Copy : Download
  const version = item.version && (mcp ? 'r' : 'v') + item.version
  return (
    <article className={cn('group relative grid min-w-0 gap-4 bg-card p-4 text-sm transition-colors [overflow-wrap:anywhere]',
      compact ? 'items-center hover:bg-secondary/40 md:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(9rem,0.8fr)] md:px-6'
        : 'grid-rows-[auto_1fr_auto] rounded-lg border hover:border-[var(--xt-brand)] hover:shadow-sm')}>
      <div className="flex min-w-0 items-center gap-3">
        <ApplicationIcon type={item.type}/>
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold leading-6">
            <a href={withBasePath(detailPath(item)) + '?returnTo=' + encodeURIComponent(returnTo)} title={item.displayName}
              className="after:absolute after:inset-0 group-hover:text-primary focus-visible:after:ring-inset focus-visible:after:ring-2 focus-visible:after:ring-ring">
              {item.displayName}
            </a>
          </h3>
          <div className="mt-1 flex items-center gap-2 text-xs leading-5 text-muted-foreground">
            <span className="shrink-0 rounded bg-muted px-1.5">{t('catalog.types.' + item.type.toLowerCase())}</span>
            <span className="truncate" title={item.coordinate}>{compact ? item.coordinate : item.namespace && '@' + item.namespace}</span>
          </div>
        </div>
      </div>
      <p className={cn('line-clamp-2 text-sm leading-[22px] text-muted-foreground', !compact && 'min-h-11')}>{item.summary || '—'}</p>
      <div className={cn('flex items-center justify-between gap-3 text-xs leading-5 text-muted-foreground', compact && 'md:flex-col md:items-end md:gap-1')}>
        <span className="min-w-0 max-w-full truncate" title={item.targets.join(', ')}>
          {item.type === 'SOFTWARE' && !version && !item.targets.length ? t('market.choose') : version}
          {item.targets.map((target, index) => <span key={target}>
            {(version || index > 0) && ' · '}<span>{mcp ? target.replace(/_/g, ' ') : target}</span>
          </span>)}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <Metric size={14} aria-hidden/>{item.primaryMetric.toLocaleString(i18n?.language)} {t(mcp ? 'market.copies' : 'market.downloads')}
        </span>
      </div>
    </article>
  )
}
