import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from '@tanstack/react-router'
import { ChevronRight, Download, FileBox } from 'lucide-react'
import type { SoftwareAppDetail, SoftwarePackage } from '@/api/types'
import { withBasePath } from '@/shared/lib/base-path'
import { catalogReturnPath } from '@/features/catalog-search/catalog-path'
import { ApplicationIcon } from '@/features/catalog-search/market-item'
import { useAppDetail, useCreateDownloadSession } from '@/features/software/use-software-queries'
import { formatLocalDateTime } from '@/shared/lib/date-time'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'

function platform(pkg: SoftwarePackage) {
  return pkg.targetOs + '/' + pkg.targetArch + (pkg.targetDistro ? ' (' + pkg.targetDistro + ')' : '')
}

function DownloadPanel({ pkg }: { pkg: SoftwarePackage }) {
  const { t } = useTranslation()
  const download = useCreateDownloadSession()
  const [error, setError] = useState('')
  async function start() {
    setError('')
    try {
      const session = await download.mutateAsync(pkg.id)
      window.location.assign(session.downloadUrl)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <aside id="software-use" tabIndex={-1} className="scroll-mt-28 space-y-4 rounded-lg border bg-card p-5 lg:sticky lg:top-24">
      <h2 className="text-base font-semibold">{t('market.get')}</h2>
      <div className="flex items-start gap-2 border-b pb-4">
        <FileBox size={18} aria-hidden className="mt-0.5 shrink-0 text-primary"/>
        <span className="font-medium">{pkg.fileName}</span>
      </div>
      <dl className="space-y-3">
        {[
          [t('softwareAppDetail.platform'), platform(pkg)],
          [t('market.version'), pkg.originalFullVersion],
          [t('market.format'), pkg.format.toUpperCase()],
          [t('softwareAppDetail.size'), (pkg.byteSize / (1024 * 1024)).toFixed(1) + ' MB'],
        ].map(([label, value]) => <div className="flex justify-between gap-4" key={label}>
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="text-right">{value}</dd>
        </div>)}
      </dl>
      {pkg.applicabilityNote && <p className="whitespace-pre-line rounded bg-secondary p-3">{pkg.applicabilityNote}</p>}
      <Button disabled={download.isPending} onClick={start} className="h-10 w-full rounded shadow-none">
        <Download size={16} aria-hidden/>{t('softwareAppDetail.download')}
      </Button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {pkg.sha256 && <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">SHA-256</summary>
        <code className="mt-2 block break-all">{pkg.sha256}</code>
      </details>}
    </aside>
  )
}

function PublishedApp({ app }: { app: SoftwareAppDetail }) {
  const { t, i18n } = useTranslation()
  const [selectedId, setSelectedId] = useState<number>()
  const releases = app.releases.map(release => ({
    ...release, packages: release.packages.filter(pkg => pkg.status === 'PUBLISHED'),
  })).filter(release => release.packages.length > 0)
  const packages = releases.flatMap(release => release.packages)
  const selected = packages.find(pkg => pkg.id === selectedId) ?? packages[0]

  return (
    <>
      <nav className="flex items-center gap-2 text-sm text-muted-foreground">
        <a href={withBasePath(catalogReturnPath('/catalog?type=SOFTWARE'))} className="shrink-0 hover:text-primary">
          {t('skillDetail.back')}
        </a>
        <ChevronRight aria-hidden size={14}/><span className="truncate">{app.name}</span>
      </nav>
      <div className="flex items-start gap-4 rounded-lg border bg-card p-6">
        <ApplicationIcon type="SOFTWARE"/>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold leading-7">{app.name}</h1>
            {app.categoryName && <span className="rounded bg-secondary px-2 text-xs leading-6 text-primary">{app.categoryName}</span>}
          </div>
          {app.description && <p className="whitespace-pre-line text-muted-foreground">{app.description}</p>}
        </div>
      </div>
      {selected ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
          <div className="space-y-4">
            <div className="sticky top-16 z-10 flex items-center justify-between bg-background py-2 lg:static lg:py-0">
              <h2 className="text-base font-semibold">{t('market.choose')}</h2>
              <a href="#software-use" className="flex items-center gap-2 text-primary lg:hidden">
                <Download size={16} aria-hidden/>{t('market.get')}
              </a>
            </div>
            {releases.map(release => (
              <section key={release.id} className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{release.displayVersion}</h3>
                  {release.publishedAt && <time className="text-xs text-muted-foreground">{formatLocalDateTime(release.publishedAt, i18n.language)}</time>}
                </div>
                {release.releaseNotes && <p className="whitespace-pre-line text-muted-foreground">{release.releaseNotes}</p>}
                {release.packages.map(pkg => (
                  <label key={pkg.id} className={cn('flex cursor-pointer items-start gap-3 rounded border p-3 hover:border-primary',
                    pkg.id === selected.id && 'border-primary bg-secondary/50')}>
                    <input type="radio" name="package" checked={selected.id === pkg.id} className="mt-1 scroll-mt-32 accent-primary"
                      onChange={() => setSelectedId(pkg.id)}/>
                    <span className="min-w-0 space-y-1">
                      <span className="block font-semibold">{platform(pkg)} · {pkg.format.toUpperCase()}</span>
                      <span className="block text-muted-foreground">{pkg.fileName}</span>
                      {release.recommendations.filter(rec => rec.packageRevisionId === pkg.id).map(rec =>
                        <span key={rec.id} className="block whitespace-pre-line text-primary">
                          {t('softwareAppDetail.recommendations')}
                          {(rec.targetOs?.toLowerCase() !== pkg.targetOs.toLowerCase()
                            || rec.targetArch?.toLowerCase() !== pkg.targetArch.toLowerCase()
                            || rec.targetDistro !== pkg.targetDistro
                            || rec.format?.toLowerCase() !== pkg.format.toLowerCase())
                            && ` · ${rec.targetOs}/${rec.targetArch} ${rec.targetDistro ?? ''} · ${rec.format}`}
                          {rec.note && ` · ${rec.note}`}
                        </span>)}
                    </span>
                  </label>
                ))}
              </section>
            ))}
          </div>
          <DownloadPanel key={selected.id} pkg={selected}/>
        </div>
      ) : <p>{t('softwareAppDetail.noReleases')}</p>}
    </>
  )
}

export function SoftwareAppDetailPage() {
  const { t } = useTranslation()
  const { slug } = useParams({ from: '/software/apps/$slug' })
  const detail = useAppDetail(slug)
  return (
    <div className="market-container space-y-6 py-6 text-sm leading-[22px] [overflow-wrap:anywhere]">
      {detail.isLoading ? <p role="status">{t('common.loading')}</p> : detail.data ? (
        <PublishedApp key={slug} app={detail.data}/>
      ) : (
        <div role="alert" className="space-y-3">
          <p>{detail.error?.message || t('softwareAppDetail.notFound')}</p>
          <button className="mr-4 text-primary underline" onClick={() => void detail.refetch()}>{t('market.retry')}</button>
          <Link to="/catalog" search={{ type: 'SOFTWARE' }}>{t('softwareAppDetail.backToCatalog')}</Link>
        </div>
      )}
    </div>
  )
}

export default SoftwareAppDetailPage
