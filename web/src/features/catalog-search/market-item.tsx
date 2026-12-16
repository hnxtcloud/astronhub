import { ArrowUpRight, Copy, Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CapabilityCatalogItem } from '@/api/types'
import { withBasePath } from '@/shared/lib/base-path'
import { ApplicationIcon } from '@/shared/components/application-icon'

function detailPath(item: CapabilityCatalogItem) {
  const slug = encodeURIComponent(item.slug)
  if (item.type === 'SOFTWARE') return '/software/apps/' + slug
  const base = { PLUGIN: 'plugins', MCP: 'mcp-servers', SKILL: 'space' }[item.type]
  return `/${base}/${encodeURIComponent(item.namespace)}/${slug}`
}

export function marketItemHref(item: CapabilityCatalogItem, returnTo: string) {
  return withBasePath(detailPath(item)) + '?returnTo=' + encodeURIComponent(returnTo)
}

export function catalogVersionLabel({ type, version }: Pick<CapabilityCatalogItem, 'type' | 'version'>) {
  if (!version || type === 'SOFTWARE') return version
  return (type === 'MCP' ? 'r' : 'v') + version
}

const softwareOsNames = { WINDOWS: 'Windows', LINUX: 'Linux', MACOS: 'macOS', UNKNOWN: 'UNKNOWN' }

export function PlatformVersions({ item }: { item: CapabilityCatalogItem }) {
  const versions = item.platformVersions ?? []
  if (!versions.length) return null
  return (
    <dl className="space-y-1 text-muted-foreground">
      {versions.map(({ targetOs, targetArch, targetDistro, version }) => {
        const platform = [targetOs && softwareOsNames[targetOs], targetArch, targetDistro].filter(Boolean).join(' · ')
        return (
          <div key={platform} className="flex flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
            <dt>{platform}</dt>
            <dd className="font-mono text-foreground">{version}</dd>
          </div>
        )
      })}
    </dl>
  )
}

export function MarketItem({ item, returnTo = '/' }: { item: CapabilityCatalogItem; returnTo?: string }) {
  const { t, i18n } = useTranslation()
  const mcp = item.type === 'MCP'
  const Metric = mcp ? Copy : Download
  const platforms = item.type === 'SOFTWARE' && Boolean(item.platformVersions?.length)
  const version = !platforms && catalogVersionLabel(item)
  const targets = item.targets.map(target => mcp ? target.replace(/_/g, ' ') : target).join(' · ')
  return (
    <article className="market-card group relative flex min-w-0 flex-col gap-3 border bg-card p-5 [overflow-wrap:anywhere]">
      <div className="flex items-center gap-3">
        <ApplicationIcon type={item.type} slug={item.slug} appId={item.id} iconVersion={item.iconVersion}/>
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold">
            <a href={marketItemHref(item, returnTo)} title={item.displayName}
              className="after:absolute after:inset-0 group-hover:text-primary focus-visible:outline-none">
              {item.displayName}
            </a>
          </h3>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0 rounded bg-muted px-1.5">{t('catalog.types.' + item.type.toLowerCase())}</span>
            <span className="truncate" title={item.coordinate}>{item.namespace ? '@' + item.namespace : item.slug}</span>
          </div>
        </div>
        <ArrowUpRight aria-hidden size={17} className="ml-auto shrink-0 self-start text-muted-foreground group-hover:text-primary"/>
      </div>
      <p title={item.summary} className="line-clamp-2 min-h-11 text-sm text-muted-foreground">{item.summary || item.coordinate}</p>
      <div className="mt-auto space-y-2 text-xs text-muted-foreground">
        {platforms ? <PlatformVersions item={item}/> : targets && <p>{targets}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3 tabular-nums">
          {version && <span className="font-mono">{version}</span>}
          <span className="flex items-center gap-1">
            <Metric size={14} aria-hidden/>{item.primaryMetric.toLocaleString(i18n?.language)} {t(mcp ? 'market.copies' : 'market.downloads')}
          </span>
          <span className="ml-auto font-medium text-primary">{t('market.action.' + item.type)}</span>
        </div>
      </div>
    </article>
  )
}
