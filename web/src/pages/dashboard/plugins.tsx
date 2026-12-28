import { useRef, useState, type FormEvent } from 'react'
import { ChevronRight, Plus, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PluginGitAdminPanel } from '@/features/plugin/plugin-git-publication'
import { PluginNpmAdminPanel } from '@/features/plugin/plugin-npm-publication'
import { PluginOfflineImportPanel } from '@/features/plugin/plugin-offline-import'
import { PluginProjectGovernance, PluginComponentEditor } from '@/features/plugin/plugin-access'
import { PluginReleasePanel } from '@/features/plugin/plugin-release-panel'
import { useAuth } from '@/features/auth/use-auth'
import { useCreatePluginProject, usePluginCommand, usePluginNamespaces, usePluginProject, usePluginProjects,
  type PluginProject, type PluginProjectInput } from '@/features/plugin/plugin-api'
import { Button, buttonVariants } from '@/shared/ui/button'
import { DashboardPageHeader } from '@/shared/components/dashboard-page-header'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Pagination } from '@/shared/components/pagination'
import { withBasePath } from '@/shared/lib/base-path'

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function PluginManagementPage() {
  const { t } = useTranslation()
  const { hasRole } = useAuth()
  const reviewer = hasRole('PLUGIN_ADMIN') || hasRole('SUPER_ADMIN')
  const [selected, setSelected] = useState<number | null>(() => {
    const value = typeof window === 'undefined' ? 0 : Number(new URLSearchParams(window.location.search).get('projectId'))
    return Number.isSafeInteger(value) && value > 0 ? value : null
  })
  const [page, setPage] = useState(0)
  const [pending, setPending] = useState(false)
  const [namespaceId, setNamespaceId] = useState('')
  const [slug, setSlug] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [summary, setSummary] = useState('')
  const [visibility, setVisibility] = useState<PluginProjectInput['visibility']>('PRIVATE')
  const [importOpen, setImportOpen] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  const pendingOnly = reviewer && pending
  const projects = usePluginProjects(page, pendingOnly)
  const items = projects.data?.items ?? []
  // A direct project link can point beyond page one. A review queue must stay within the filter.
  const currentId = pendingOnly
    ? items.find(item => item.id === selected)?.id ?? items[0]?.id ?? null
    : selected ?? items[0]?.id ?? null
  const project = usePluginProject(currentId)
  const current = project.isError ? undefined : project.data
  const target = current?.canManage ? current : undefined
  const search = new URLSearchParams({ tab: 'PLUGIN' })
  if (target) {
    search.set('projectId', String(target.id))
    search.set('namespace', target.namespace)
    search.set('slug', target.slug)
    search.set('visibility', target.visibility)
  }
  const namespaces = usePluginNamespaces()
  const create = useCreatePluginProject(id => {
    setPending(false)
    setPage(0)
    setSelected(id)
    setSlug('')
    setDisplayName('')
    setSummary('')
  })
  function createProject(event: FormEvent) {
    event.preventDefault()
    create.mutate({ namespaceId: Number(namespaceId), slug, displayName, summary, visibility })
  }
  function selectProject(id: number) {
    setSelected(id)
    if (window.matchMedia?.('(max-width: 1023px)').matches) {
      detail.current?.focus({ preventScroll: true })
      detail.current?.scrollIntoView({ block: 'start' })
    }
  }
  return <div className="w-full max-w-7xl space-y-5 [overflow-wrap:anywhere]">
    <DashboardPageHeader title={t('pluginManagement.title')} actions={
      <div className="flex flex-wrap gap-2 [&>*]:max-w-full [&>*]:whitespace-normal">
        <Button variant="outline" aria-expanded={importOpen} aria-controls="plugin-import" onClick={() => setImportOpen(!importOpen)}>
          <Upload aria-hidden="true" className="size-4" />{t('pluginImport.title')}
        </Button>
        <a className={buttonVariants()} href={withBasePath('/dashboard/publish?' + search)}>
          <Plus aria-hidden="true" className="size-4" />{t('pluginManagement.publishVersion')}
        </a>
      </div>
    } />
    <section id="plugin-import" hidden={!importOpen} className="space-y-4 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">{t('pluginImport.title')}</h2>
      <PluginOfflineImportPanel embedded reviewer={reviewer} namespaces={namespaces.data ?? []}
        projectId={target?.id} namespaceId={target?.namespaceId} />
    </section>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]">
      <aside className="min-w-0 rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="font-semibold">{t('pluginManagement.projects')}</h2>
          {reviewer && <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm">
            <input className="size-4 accent-primary" type="checkbox" checked={pendingOnly}
              onChange={e => { setPending(e.target.checked); setSelected(null); setPage(0) }} />
            {t('pluginManagement.pendingOnly')}
          </label>}
        </div>
        {projects.isLoading && <p className="p-4" role="status">{t('common.loading')}</p>}
        {projects.error && <p role="alert" className="p-4 text-destructive">{projects.error.message}</p>}
        <ul className="max-h-56 divide-y overflow-y-auto lg:max-h-[60vh]">{items.map(item => <li key={item.id}>
          <button type="button" aria-current={currentId === item.id ? 'true' : undefined} onClick={() => selectProject(item.id)}
            className="flex w-full items-center gap-3 border-l-[3px] border-transparent py-3 pl-3 pr-2 text-left hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=true]:border-primary aria-[current=true]:bg-secondary">
            <ApplicationIcon type="PLUGIN" slug={item.slug} size="row" />
            <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{item.displayName}</span>
              <span className="block text-xs text-muted-foreground">@{item.namespace}/{item.slug}</span></span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button></li>)}</ul>
        {projects.data && !items.length && <p className="p-4 text-sm text-muted-foreground" role="status">
          {t(pendingOnly ? 'pluginManagement.noPending' : 'pluginManagement.empty')}
        </p>}
        {((projects.data?.total ?? 0) > 20 || page > 0) && <Pagination page={page} className="px-3"
          totalPages={Math.max(page + 1, Math.ceil((projects.data?.total ?? 0) / 20))}
          onPageChange={next => { setSelected(null); setPage(next) }} />}
        <details className="border-t px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">{t('pluginManagement.createProject')}</summary>
          <form onSubmit={createProject} className="mt-4 grid min-w-0 grid-cols-1 gap-4">
            <label className="min-w-0 space-y-1 text-sm">{t('pluginManagement.namespace')}<select required className={selectClass} value={namespaceId} onChange={e => setNamespaceId(e.target.value)}>
              <option value="">{t('pluginManagement.selectNamespace')}</option>
              {(namespaces.data ?? []).filter(n => n.status === 'ACTIVE').map(n => <option key={n.id} value={n.id}>{n.displayName}</option>)}
            </select></label>
            <label className="space-y-1 text-sm">{t('pluginManagement.slug')}<Input required maxLength={64} value={slug} onChange={e => setSlug(e.target.value)} /></label>
            <label className="space-y-1 text-sm">{t('pluginManagement.displayName')}<Input required maxLength={200} value={displayName} onChange={e => setDisplayName(e.target.value)} /></label>
            <label className="space-y-1 text-sm">{t('pluginManagement.visibility')}<select className={selectClass} value={visibility} onChange={e => {
              const value = e.target.value
              if (value === 'PRIVATE' || value === 'NAMESPACE_ONLY' || value === 'PUBLIC') setVisibility(value)
            }}>
              {['PRIVATE', 'NAMESPACE_ONLY', 'PUBLIC'].map(value => <option key={value} value={value}>{t(`pluginManagement.visibilityValues.${value}`)}</option>)}
            </select></label>
            <label className="space-y-1 text-sm">{t('pluginManagement.summary')}<Textarea maxLength={30000} value={summary} onChange={e => setSummary(e.target.value)} /></label>
            <div><Button type="submit" disabled={create.isPending || !namespaceId}>{t('pluginManagement.createProject')}</Button></div>
            {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
            {namespaces.error && <p role="alert" className="text-sm text-destructive">{namespaces.error.message}</p>}
          </form>
        </details>
      </aside>
      <div className="min-w-0 scroll-mt-20 space-y-5 focus:outline-none" ref={detail} tabIndex={-1}>
        {project.isLoading && <p role="status">{t('common.loading')}</p>}
        {project.error && <p role="alert" className="text-destructive">{project.error.message}</p>}
        {current && <PluginProjectEditor key={current.id} project={current} pending={pendingOnly}
          direct={hasRole('SUPER_ADMIN')} reviewer={reviewer} />}
      </div>
    </div>
    {reviewer && <section className="space-y-3">
      <h2 className="font-semibold">{t('pluginManagement.channelSettings')}</h2>
      <PluginNpmAdminPanel />
      <PluginGitAdminPanel />
    </section>}
  </div>
}

function PluginProjectEditor({ project, direct, reviewer, pending }: {
  project: PluginProject
  direct: boolean
  reviewer: boolean
  pending: boolean
}) {
  const { t } = useTranslation()
  const command = usePluginCommand()
  const [name, setName] = useState(project.displayName)
  const [summary, setSummary] = useState(project.summary ?? '')
  const [version, setVersion] = useState('')
  const [changelog, setChangelog] = useState('')
  const releases = pending
    ? project.releases.filter(release => release.status === 'PENDING_REVIEW' && !release.publication)
    : project.releases
  return <>
    <header className="space-y-1">
      <h2 className="text-xl font-semibold">{project.displayName}</h2>
      <p className="text-sm text-muted-foreground">@{project.namespace}/{project.slug} · {t(`pluginManagement.visibilityValues.${project.visibility}`)}</p>
    </header>
    <section className="space-y-3">
      <h3 className="font-medium">{t(pending ? 'pluginManagement.pendingVersions' : 'pluginManagement.versions')} ({releases.length})</h3>
      {!releases.length && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        {t(pending ? 'pluginManagement.noPending' : 'pluginManagement.noVersions')}
      </p>}
      {releases.map((release, index) => <PluginReleasePanel key={release.id} release={release}
        autoOpen={pending && index === 0} canManage={project.canManage} canReview={reviewer && project.canReview}
        canGovern={project.canGovern} direct={direct} />)}
      {project.canManage && !pending && <>
      <details><summary className="cursor-pointer text-sm font-medium">{t('pluginManagement.manualDraft')}</summary>
      <form className="mt-3 space-y-3" onSubmit={e => { e.preventDefault(); command.mutate({ path: `/projects/${project.id}/releases`, body: { version, changelog } }) }}>
        <label className="block space-y-1 text-sm">{t('pluginManagement.version')}<Input required maxLength={64} placeholder="1.0.0" value={version} onChange={e => setVersion(e.target.value)} /></label>
        <label className="block space-y-1 text-sm">{t('pluginManagement.changelog')}<Textarea maxLength={30000} value={changelog} onChange={e => setChangelog(e.target.value)} /></label>
        <Button type="submit" variant="outline" disabled={command.isPending}>{t('pluginManagement.createDraft')}</Button>
      </form>
      </details>
      </>}
    </section>
    {command.error && <p role="alert" className="text-sm text-destructive">{command.error.message}</p>}
    <details className="space-y-4 rounded-lg border bg-card p-4">
      <summary className="cursor-pointer font-medium">{t('pluginManagement.settings')}</summary>
      {project.canManage && <>
      <details><summary className="cursor-pointer text-sm font-medium">{t('pluginManagement.editProject')}</summary>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); command.mutate({ path: `/projects/${project.id}`, method: 'PATCH', body: { displayName: name, summary } }) }}>
        <label className="block space-y-1 text-sm">{t('pluginManagement.editName')}<Input required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="block space-y-1 text-sm">{t('pluginManagement.summary')}<Textarea maxLength={30000} value={summary} onChange={e => setSummary(e.target.value)} /></label>
        <Button type="submit" variant="outline" disabled={command.isPending}>{t('pluginManagement.saveMetadata')}</Button>
      </form>
      </details>
      </>}
      <PluginComponentEditor project={project} />
      {project.canGovern && <PluginProjectGovernance project={project} />}
    </details>
  </>
}
