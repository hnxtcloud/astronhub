import { Copy, Download } from '@icon-park/react'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { useTranslation } from 'react-i18next'
import type { CapabilityCatalogItem } from '@/api/types'
import { catalogVersionLabel, marketItemHref, PlatformVersions } from './market-item'

const titleClassName = 'break-words rounded-sm underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function CatalogResult({ item, returnTo }: { item: CapabilityCatalogItem; returnTo: string }) {
  const { t, i18n } = useTranslation()
  const MetricIcon = item.type === 'MCP' ? Copy : Download
  const metricCount = item.primaryMetric.toLocaleString(i18n?.language)
  const metricLabel = item.type === 'MCP'
    ? t('catalog.copies', { value: metricCount })
    : t('skillCard.downloads', { value: metricCount })
  const version = catalogVersionLabel(item)
  const platformVersions = item.type === 'SOFTWARE' ? item.platformVersions ?? [] : []

  return (
    <article className="grid min-w-0 gap-3 px-5 py-4 transition-colors [overflow-wrap:anywhere] hover:bg-[hsl(var(--xt-tint))] md:grid-cols-[minmax(0,7fr)_minmax(0,13fr)_minmax(0,4fr)] md:items-center md:gap-x-5">
      <div className="flex min-w-0 items-center gap-3">
        <ApplicationIcon type={item.type} slug={item.slug} appId={item.id} iconVersion={item.iconVersion} size="row"/>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-foreground">
            <a href={marketItemHref(item, returnTo)} className={titleClassName}>{item.displayName}</a>
          </h3>
          <p className="mt-1 truncate font-mono text-xs text-muted-foreground" title={item.coordinate}>{item.coordinate}</p>
        </div>
      </div>
      <div className="min-w-0 space-y-1">
        {item.summary && <p className="line-clamp-2 break-words text-sm text-muted-foreground" title={item.summary}>{item.summary}</p>}
        {item.targets.length > 0 && (
          <p className="break-words text-sm text-muted-foreground">
            {item.targets.map((target) => item.type === 'MCP' ? target.replace(/_/g, ' ') : target).join(', ')}
          </p>
        )}
        {platformVersions.length > 0 && <PlatformVersions item={item}/>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums md:justify-end">
        {version && !platformVersions.length && <span className="break-all">{version}</span>}
        {item.type === 'SOFTWARE' && !version && !item.targets.length && <span>{t('market.choose')}</span>}
        <span className="inline-flex items-center gap-1" title={metricLabel}>
          <MetricIcon size={16} className="inline-flex" aria-hidden="true" />
          <span className="sr-only">{metricLabel}</span>
          <span aria-hidden="true">{metricCount}</span>
        </span>
      </div>
    </article>
  )
}
