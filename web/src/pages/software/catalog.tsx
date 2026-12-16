import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { Card } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { Button } from '@/shared/ui/button'
import { Pagination } from '@/shared/components/pagination'
import {
  usePublishedApps,
  useSoftwareCategories,
} from '@/features/software/use-software-queries'

/**
 * Portal software catalog: browse published applications with keyword and
 * category filters. Downloads happen on the app detail page per package.
 */
export function SoftwareCatalogPage() {
  const { t } = useTranslation()
  const filters = useSearch({ from: '/software' })
  const navigate = useNavigate()
  const { q: keyword = '', category: categoryCode = '', os: targetOs = '', arch: targetArch = '', page = 0 } = filters
  const [searchInput, setSearchInput] = useState(keyword)
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, String(value))
  }
  const returnTo = '/software?' + params.toString()
  function update(next: Partial<typeof filters>) {
    void navigate({ to: '/software', replace: true, search: previous => ({ ...previous, page: undefined, ...next }) })
  }
  function search() {
    update({ q: searchInput.trim() || undefined })
  }

  const categories = useSoftwareCategories()
  const apps = usePublishedApps({
    keyword: keyword || undefined,
    categoryCode: categoryCode || undefined,
    targetOs: targetOs || undefined,
    targetArch: targetArch || undefined,
    page,
    size: 20,
  })

  const totalPages = Math.max(1, Math.ceil((apps.data?.total ?? 0) / 20))

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{t('softwareCatalog.title')}</h1>
        <Link className="mt-2 inline-block text-sm text-primary hover:underline" to="/catalog" search={{ type: 'SOFTWARE', q: keyword || undefined }}>{t('catalog.title')}</Link>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-card p-4">
        <Input
          className="max-w-xs"
          placeholder={t('softwareCatalog.searchPlaceholder')}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              search()
            }
          }}
        />
        <Button onClick={search}>{t('nav.search')}</Button>
        <label className="text-sm">{t('softwareCatalog.os')}
          <select className="ml-2 h-8 rounded-sm border border-input bg-card px-2" value={targetOs} onChange={event => update({ os: event.target.value || undefined })}>
            <option value="">{t('softwareCatalog.allSystems')}</option>
            <option value="WINDOWS">Windows</option><option value="LINUX">Linux</option><option value="MACOS">macOS</option>
          </select>
        </label>
        <label className="text-sm">{t('softwareCatalog.arch')}
          <select className="ml-2 h-8 rounded-sm border border-input bg-card px-2" value={targetArch} onChange={event => update({ arch: event.target.value || undefined })}>
            <option value="">{t('softwareCatalog.allArchitectures')}</option>
            {['X86', 'X86_64', 'ARM64', 'NOARCH'].map(arch => <option key={arch} value={arch}>{arch}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={categoryCode === '' ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => update({ category: undefined })}
          >
            {t('softwareCatalog.allCategories')}
          </Button>
          {(categories.data ?? []).map((category) => (
            <Button
              key={category.code}
              variant={categoryCode === category.code ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => update({ category: category.code })}
            >
              {category.name}
            </Button>
          ))}
        </div>
      </div>

      {apps.isLoading ? (
        <p className="text-muted-foreground">{t('common.loading')}</p>
      ) : apps.isError ? (
        <div role="alert">{t('catalog.error')} <Button variant="link" onClick={() => void apps.refetch()}>{t('market.retry')}</Button></div>
      ) : (apps.data?.items.length ?? 0) === 0 ? (
        <Card className="p-8 text-center text-muted-foreground">
          {t('softwareCatalog.empty')}
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(apps.data?.items ?? []).map((app) => (
            <Link key={app.id} to="/software/apps/$slug" params={{ slug: app.slug }} search={{ returnTo }}>
              <Card className="market-card h-full space-y-3 p-5 [overflow-wrap:anywhere]">
                <div className="flex items-center gap-3 font-semibold"><ApplicationIcon type="SOFTWARE" slug={app.slug} appId={app.id} iconVersion={app.iconVersion} />{app.name}</div>
                {app.categoryName ? (
                  <div className="text-xs text-muted-foreground">{app.categoryName}</div>
                ) : null}
                <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
                  {app.description ?? ''}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {(apps.data?.total ?? 0) > 20 ? (
        <Pagination page={page} totalPages={totalPages} onPageChange={value => update({ page: value || undefined })} />
      ) : null}
    </div>
  )
}

export default SoftwareCatalogPage
