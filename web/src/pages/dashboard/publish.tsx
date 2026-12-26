import { useRef } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Blocks, Cable, Package, Terminal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { McpPublication } from '@/features/mcp/mcp-publication'
import { PublicationEditor } from '@/features/publication/publication-editor'
import { normalizePublishPrefill } from '@/features/publish/publish-prefill'
import { usePublicationTask, type PublicationDraft } from '@/features/publication/publication-api'
import { publicationTab, publicationTabs, type PublicationTab } from '@/features/publication/publication-type'
import { DashboardPageHeader } from '@/shared/components/dashboard-page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui/tabs'

const tabIcons = { SKILL: Terminal, PLUGIN: Blocks, SOFTWARE: Package, MCP: Cable }

export function PublishPage() {
  const { t } = useTranslation()
  const search = useSearch({ from: '/dashboard/publish' })
  const tabSearches = useRef<Partial<Record<PublicationTab, typeof search>>>({})
  const navigate = useNavigate()
  const task = usePublicationTask(search.task)
  const normalized = normalizePublishPrefill(search)
  const requestedTab = search.tab ?? (search.appId ? 'SOFTWARE' : search.projectId ? 'PLUGIN' : 'SKILL')
  const activeTab = (search.task && publicationTab(task.data?.draft.type)) || requestedTab
  const prefill: PublicationDraft = {
    ...(normalized.namespace ? { namespace: normalized.namespace } : {}),
    ...(search.visibility ? { visibility: normalized.visibility } : {}),
    ...(search.slug || normalized.resubmitSkill ? { slug: search.slug || normalized.resubmitSkill } : {}),
    ...(search.appId ? { appId: search.appId, type: 'SOFTWARE', name: search.name } : {}),
    ...(search.projectId ? { projectId: search.projectId } : {}),
  }
  return <div className="w-full max-w-5xl space-y-6">
    <DashboardPageHeader title={t('publication.title')} actions={
      <Link to="/dashboard/publications" className="shrink-0 text-sm font-medium text-primary hover:underline">{t('publication.mine')}</Link>
    } />
    <Tabs className="rounded-lg border bg-card p-4 sm:p-6" value={activeTab} onValueChange={value => {
      const tab = publicationTab(value)
      if (!tab || tab === activeTab) return
      tabSearches.current[activeTab] = { ...search, tab: activeTab }
      void navigate({ to: '/dashboard/publish', search: tabSearches.current[tab] ?? { tab } })
    }}>
      <TabsList ariaLabel={t('publication.type')} className="flex w-full gap-2">
        {publicationTabs.map(tab => {
          const Icon = tabIcons[tab]
          return <TabsTrigger key={tab} value={tab} className="flex-1 gap-2 px-2">
            <Icon aria-hidden="true" className="hidden h-4 w-4 shrink-0 sm:block" />
            {t(`publication.tabs.${tab}`)}
          </TabsTrigger>
        })}
      </TabsList>
      {activeTab === 'MCP' && <TabsContent value="MCP" className="pt-6">
        <McpPublication key={search.entryId ?? 'new'} entryId={search.entryId} />
      </TabsContent>}
      {activeTab !== 'MCP' && <TabsContent value={activeTab} className="space-y-5 pt-6">
        {activeTab === 'SKILL' && normalized.resubmitSkill && normalized.resubmitVersion &&
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">
            {t('publish.resubmitNotice.title', { skill: `@${normalized.namespace}/${normalized.resubmitSkill}`, version: normalized.resubmitVersion })}
            {' '}{t('publish.resubmitNotice.description')}
          </p>}
        <PublicationEditor key={requestedTab} type={activeTab} taskId={search.task}
          prefill={Object.keys(prefill).length ? prefill : undefined}
          onTaskChange={taskId => { void navigate({ to: '/dashboard/publish', search: { ...search, task: taskId }, replace: true }) }}
          onNew={() => { void navigate({ to: '/dashboard/publish', search: { tab: activeTab } }) }} />
        {activeTab === 'PLUGIN' && <Link to="/dashboard/plugins" search={{ projectId: search.projectId }}
          className="inline-block text-sm font-medium text-primary hover:underline">{t('pluginManagement.title')}</Link>}
      </TabsContent>}
    </Tabs>
  </div>
}
