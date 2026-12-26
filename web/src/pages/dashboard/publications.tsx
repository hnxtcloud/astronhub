import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { usePublicationContents, usePublicationTasks, type PublicationContent, type PublicationTask } from '@/features/publication/publication-api'
import { publicationTab, publicationTypeFilter, publicationTypeFilters, type PublicationTypeFilter } from '@/features/publication/publication-type'
import { DashboardPageHeader } from '@/shared/components/dashboard-page-header'
import { Pagination } from '@/shared/components/pagination'
import { buttonVariants } from '@/shared/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs'
import { withBasePath } from '@/shared/lib/base-path'

type PublicationView = 'content' | 'tasks'
const publicationViews: readonly PublicationView[] = ['content', 'tasks']

function managementPath(item: PublicationContent) {
  if (item.type === 'MCP') return `/dashboard/mcp-servers?entryId=${item.resourceId}`
  if (item.type === 'PLUGIN') return `/dashboard/plugins?projectId=${item.resourceId}`
  if (item.type === 'SOFTWARE') return `/admin/software?appId=${item.resourceId}&slug=${encodeURIComponent(item.slug ?? '')}`
  return `/dashboard/skills?namespace=${encodeURIComponent(item.namespace ?? '')}&q=${encodeURIComponent(item.slug ?? '')}`
}

function PublicationContentList({ items }: { items: PublicationContent[] }) {
  const { t } = useTranslation()
  return <div className="divide-y rounded-lg border bg-card px-4">
    {items.map(item => <article key={`${item.type}:${item.resourceId}`} className="flex flex-wrap items-center justify-between gap-4 py-5">
      <div className="min-w-0"><h2 className="break-words font-semibold">
        {item.type === 'SKILL' && item.namespace && item.slug
          ? <Link to="/space/$namespace/$slug" params={{ namespace: item.namespace, slug: item.slug }}
              search={{ returnTo: '/dashboard/publications' }} className="underline-offset-4 hover:text-primary hover:underline">{item.name}</Link>
          : item.name}
      </h2>
        <p className="mt-1 break-all text-sm text-muted-foreground">{t(`publication.types.${item.type}`)} · {item.namespace ? `@${item.namespace}/` : ''}{item.slug}{item.version ? ` · ${item.version}` : ''}</p></div>
      <div className="flex items-center gap-4 text-sm">
        <Link className="font-medium text-primary hover:underline" to="/dashboard/publish" search={{ tab: publicationTab(item.type),
          entryId: item.type === 'MCP' ? item.resourceId : undefined, namespace: item.namespace,
          visibility: item.visibility === 'AUTHENTICATED' ? undefined : item.visibility, slug: item.slug,
          name: item.type === 'SOFTWARE' ? item.name : undefined,
          projectId: item.type === 'PLUGIN' ? item.resourceId : undefined,
          appId: item.type === 'SOFTWARE' ? item.resourceId : undefined }}>{t('publication.update')}</Link>
        <a className="text-muted-foreground hover:text-foreground hover:underline" href={withBasePath(managementPath(item))}>{t('publication.manage')}</a>
      </div>
    </article>)}
    {items.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">{t('publication.emptyContent')}</p>}
  </div>
}

function PublicationTaskList({ items }: { items: PublicationTask[] }) {
  const { t } = useTranslation()
  return <div className="divide-y rounded-lg border bg-card px-4">
    {items.map(task => <article key={task.id} className="flex flex-wrap items-center justify-between gap-4 py-5">
      <div className="min-w-0"><h2 className="break-words font-semibold">{task.draft.name || task.fileName || t('publication.new')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t(`publication.states.${task.status}`)}
          {task.progress.results.length > 0 ? ` · ${task.progress.results.map(result => t(`publication.states.${result.status}`, { defaultValue: result.status })).join(' / ')}` : ''}</p>
        {task.progress.error && <p className="mt-1 text-sm text-destructive">{task.progress.error}</p>}</div>
      <Link className="text-sm font-medium text-primary hover:underline" to="/dashboard/publish" search={{ tab: publicationTab(task.draft.type), task: task.id }}>
        {t(['COMPLETE', 'CANCELLED'].includes(task.status) ? 'publication.viewContent' : 'publication.continue')}</Link>
    </article>)}
    {items.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">{t('publication.emptyTasks')}</p>}
  </div>
}

export function PublicationsPage() {
  const { t } = useTranslation()
  const [view, setView] = useState<PublicationView>('content')
  const [type, setType] = useState<PublicationTypeFilter>('ALL')
  const [page, setPage] = useState(0)
  const content = usePublicationContents(type, page)
  const tasks = usePublicationTasks(page)
  const query = view === 'content' ? content : tasks
  return <div className="min-w-0 space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-4"><DashboardPageHeader title={t('publication.mine')} />
      <Link to="/dashboard/publish" className={buttonVariants()}>{t('publication.new')}</Link></div>
    <Tabs value={view} onValueChange={value => { setView(value === 'tasks' ? 'tasks' : 'content'); setPage(0) }}>
      <TabsList ariaLabel={t('publication.mine')}>
        {publicationViews.map(value => <TabsTrigger key={value} value={value}>{t(`publication.${value}`)}</TabsTrigger>)}
      </TabsList>
      <TabsContent value="content" className="pt-6">
        <Tabs value={type} onValueChange={value => { setType(publicationTypeFilter(value)); setPage(0) }}>
          <TabsList ariaLabel={t('publication.type')} className="gap-1 rounded-xl border-b-0 bg-muted/70 p-1 shadow-none">
            {publicationTypeFilters.map(value => <TabsTrigger key={value} value={value}
              className="rounded-lg border-b-0 px-4 py-2 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=inactive]:text-muted-foreground">
              {t(value === 'ALL' ? 'publication.allTypes' : `publication.tabs.${value}`)}
            </TabsTrigger>)}
          </TabsList>
          <TabsContent key={type} value={type} className="pt-4">
            {content.isPending && <p role="status" className="py-8 text-sm text-muted-foreground">{t('common.loading')}</p>}
            {content.error && <p role="alert" className="text-sm text-destructive">{content.error.message}</p>}
            {!content.isPending && !content.error && <PublicationContentList items={content.data?.items ?? []} />}
          </TabsContent>
        </Tabs>
      </TabsContent>
      <TabsContent value="tasks" className="pt-6">
        {tasks.isPending && <p role="status" className="py-8 text-sm text-muted-foreground">{t('common.loading')}</p>}
        {tasks.error && <p role="alert" className="text-sm text-destructive">{tasks.error.message}</p>}
        {!tasks.isPending && !tasks.error && <PublicationTaskList items={tasks.data?.items ?? []} />}
      </TabsContent>
    </Tabs>
    {(query.data?.total ?? 0) > 20 && <Pagination page={page} totalPages={Math.ceil((query.data?.total ?? 0) / 20)} onPageChange={setPage} />}
  </div>
}
