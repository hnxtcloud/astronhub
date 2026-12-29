import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { withBasePath } from '@/shared/lib/base-path'
import { catalogReturnPath } from '@/features/catalog-search/catalog-path'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { ShareLinkButton } from '@/shared/components/share-link-button'
import { CopyButton } from '@/shared/components/copy-button'
import type { PluginProject, PluginRelease } from './plugin-api'
import {
  publishedPath,
  usePublishedPlugin,
  usePublishedPluginRelease,
  usePluginFiles,
  usePluginFile,
  usePluginInstructions,
  usePluginComponents,
  usePluginGovernance,
  type PluginComponent,
} from './plugin-access-api'

const selectClass =
  'h-8 rounded-sm border border-input bg-card px-3 text-sm'
export function PluginPublishedDetail({
  namespace,
  slug,
}: {
  namespace: string
  slug: string
}) {
  const { t } = useTranslation()
  const plugin = usePublishedPlugin(namespace, slug)
  const [runtime, setRuntime] = useState('')
  const [chosen, setChosen] = useState('')
  const versions = plugin.data?.versions ?? []
  const version =
    chosen ||
    versions.find((v) => v.id === plugin.data?.latestReleaseId)?.version ||
    versions[0]?.version ||
    ''
  const base = publishedPath(namespace, slug)
  const release = usePublishedPluginRelease(base, version)
  const distributions = release.data?.distributions ?? []
  const selected = distributions.find(item => item.runtimeKey === runtime) ?? distributions[0]
  return (
    <div className="mx-auto max-w-[1480px] space-y-6 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a className="text-primary hover:underline" href={withBasePath(catalogReturnPath('/catalog?type=PLUGIN'))}>{t('skillDetail.back')}</a>
        {plugin.data && !plugin.error && <ShareLinkButton />}
      </div>
      {plugin.isLoading && <p role="status">{t('common.loading')}</p>}
      {plugin.error && <p role="alert">{plugin.error.message}</p>}
      {plugin.data && (
        <>
          <header className="flex items-start gap-4 rounded-2xl border bg-card p-4 sm:gap-6 sm:p-6">
            <ApplicationIcon type="PLUGIN" slug={slug} size="detail" />
            <div className="min-w-0 space-y-2">
              <h1 className="text-xl font-semibold">{plugin.data.displayName}</h1>
              <p className="font-mono text-xs text-muted-foreground">@{namespace}/{slug}</p>
              <p>{plugin.data.summary}</p>
            </div>
          </header>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex flex-wrap items-center gap-3 text-sm">
              {t('pluginAccess.publishedVersion')}
              <select
                className={selectClass}
                value={version}
                onChange={(e) => setChosen(e.target.value)}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.version}>
                    {v.version}
                  </option>
                ))}
              </select>
            </label>
            {distributions.length > 1 && <label className="flex items-center gap-3">
              {t('market.host')}
              <select className={selectClass} value={selected?.runtimeKey} onChange={e => setRuntime(e.target.value)}>
                {distributions.map(item => <option key={item.runtimeKey} value={item.runtimeKey}>{item.runtimeKey}</option>)}
              </select>
            </label>}
          </div>
          {release.isLoading && <p role="status">{t('common.loading')}</p>}
          {release.error && <p role="alert">{release.error.message}</p>}
          {release.data && (
            <section id="plugin-use" className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">

              {selected && (
                <article
                  key={`${version}-${selected.runtimeKey}`}
                  className="space-y-4 rounded-lg border bg-card p-5 lg:col-start-2 lg:row-start-1"
                >
                  <h2 className="font-semibold">
                    {selected.runtimeKey}: {selected.nativeName}@{selected.nativeVersion}
                  </h2>
                  <p className="text-sm">
                    {t(`pluginManagement.evidence.${selected.compatibilityEvidence}`)}{' '}
                    · {t(`pluginManagement.evidence.${selected.securityAssessment}`)}
                  </p>
                  <details>
                    <summary className="cursor-pointer text-sm">{t('pluginManagement.inspectEvidence')}</summary>
                    <p className="mt-2 break-all font-mono text-xs">SHA256 {selected.sha256}</p>
                  </details>
                  <PluginInstallPanel
                    path={`${base}/${encodeURIComponent(version)}`}
                    runtime={selected.runtimeKey ?? ''}
                  />
                  <PluginFileBrowser
                    path={`${base}/${encodeURIComponent(version)}`}
                    runtime={selected.runtimeKey ?? ''}
                  />
                </article>
              )}
              <div className="min-w-0 space-y-4 rounded-lg border bg-card p-5 lg:col-start-1 lg:row-start-1">
                {release.data.changelog && <p className="whitespace-pre-wrap">{release.data.changelog}</p>}
                <PluginMcpInventory distributions={selected ? [selected] : []} />
                <PluginComponentList components={plugin.data.components} />
              </div>
            </section>
          )}
          {!release.data && <PluginComponentList components={plugin.data.components} />}
        </>
      )}
    </div>
  )
}

/**
 * Surfaces the MCP component inventory declared in distribution evidence: resolved
 * mcpServers references, inline manifest declarations, and .mcp.json / mcp.json files.
 * Renders nothing when the package declares no MCP components.
 */
export function PluginMcpInventory({
  distributions,
}: {
  distributions: PluginRelease['distributions']
}) {
  const { t } = useTranslation()
  const sections: { runtime: string; inline: boolean; paths: string[] }[] = []
  for (const distribution of distributions) {
    const paths = new Set<string>()
    let inline = false
    try {
      const evidence: unknown = JSON.parse(distribution.inventoryJson)
      if (evidence && typeof evidence === 'object' && !Array.isArray(evidence)) {
        const resources = (evidence as { resources?: unknown }).resources
        if (resources && typeof resources === 'object' && !Array.isArray(resources)) {
          const mcpServers = (resources as Record<string, unknown>).mcpServers
          if (typeof mcpServers === 'string') {
            paths.add(mcpServers)
          } else if (Array.isArray(mcpServers)) {
            for (const entry of mcpServers) {
              if (typeof entry === 'string') paths.add(entry)
            }
          } else if (mcpServers && typeof mcpServers === 'object') {
            inline = true
          }
        }
        const files = (evidence as { files?: unknown }).files
        if (Array.isArray(files)) {
          for (const file of files) {
            if (
              typeof file === 'string'
              && (file === 'mcp.json' || file.endsWith('/mcp.json') || file.endsWith('.mcp.json'))
            ) {
              paths.add(file)
            }
          }
        }
      }
    } catch {
      // Malformed inventory stays silent; the package itself remains installable.
    }
    if (inline || paths.size > 0) {
      sections.push({ runtime: distribution.runtimeKey ?? '', inline, paths: [...paths] })
    }
  }
  if (sections.length === 0) return null
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">{t('pluginAccess.mcpInventory.title')}</h2>
      {sections.map((section) => (
        <div key={section.runtime} className="space-y-2 text-sm">
          <p className="font-medium">{section.runtime}</p>
          {section.inline && (
            <p className="text-muted-foreground">{t('pluginAccess.mcpInventory.inline')}</p>
          )}
          {section.paths.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 font-mono text-xs">
              {section.paths.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}
function PluginInstallPanel({
  path,
  runtime,
}: {
  path: string
  runtime: string
}) {
  const { t } = useTranslation()
  const [requested, setRequested] = useState(false)
  const [shell, setShell] = useState('posix')
  const instructions = usePluginInstructions(path, runtime, requested)
  const command = shell === 'powershell' && instructions.data?.powershellCommand
    ? instructions.data.powershellCommand : instructions.data?.command
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4">
        <a
          className="text-sm underline"
          href={withBasePath(
            `${path}/download?runtime=${encodeURIComponent(runtime)}`
          )}
        >
          {t('pluginAccess.downloadArchive')}
        </a>
        <Button disabled={instructions.isFetching} onClick={() => setRequested(true)}>
          {t('pluginAccess.generateInstall')}
        </Button>
      </div>
      {instructions.error && (
        <p role="alert" className="text-sm text-destructive">
          {instructions.error.message}
        </p>
      )}
      {instructions.data && (
        <>
          <p className="max-w-prose text-sm">
            {t(`pluginAccess.preparation.${instructions.data.preparation}`)}
          </p>
          {instructions.data.powershellCommand && (
            <label className="flex items-center gap-3 text-sm">
              {t('pluginAccess.shell')}
              <select className={selectClass} value={shell} onChange={event => setShell(event.target.value)}>
                <option value="posix">{t('pluginAccess.posixShell')}</option>
                <option value="powershell">PowerShell</option>
              </select>
            </label>
          )}
          {command && <div className="space-y-2">
            <pre className="overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-sm">{command}</pre>
            <CopyButton key={command} text={command} ariaLabel={t('landing.astronhubCli.copyInstall')} />
          </div>}
          {instructions.data.marketplaceJson && (
            <details><summary className="cursor-pointer text-sm">{t('common.expand')}</summary>
            <pre className="overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">
              {instructions.data.marketplaceJson}
            </pre>
            </details>
          )}
          <p className="text-xs text-muted-foreground">
            {t('pluginAccess.notRuntimeVerified')}
          </p>
        </>
      )}
    </div>
  )
}
export function PluginFileBrowser({
  path,
  runtime,
}: {
  path: string
  runtime: string
}) {
  const { t } = useTranslation()
  const files = usePluginFiles(path, runtime)
  const [selected, setSelected] = useState('')
  const file = usePluginFile(path, runtime, selected)
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer text-sm">
        {t('pluginAccess.browseFiles')}
      </summary>
      {files.error && (
        <p role="alert" className="text-sm text-destructive">
          {files.error.message}
        </p>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <ul className="max-h-72 overflow-auto text-sm">
          {files.data?.files.map((name) => (
            <li key={name}>
              <button
                className="w-full break-all rounded p-2 text-left hover:bg-accent focus-visible:ring-2"
                aria-pressed={selected === name}
                onClick={() => setSelected(name)}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
        <div>
          {file.error && (
            <p role="alert" className="text-sm text-destructive">
              {file.error.message}
            </p>
          )}
          {file.data && (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-3 text-xs">
              {file.data.content}
            </pre>
          )}
        </div>
      </div>
    </details>
  )
}
function PluginComponentList({
  components,
  onUnlink,
}: {
  components: PluginComponent[]
  onUnlink?: (id: number) => void
}) {
  const { t } = useTranslation()
  return (
    <section className="space-y-3">
      <h2 className="font-medium">{t('pluginAccess.components')}</h2>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">{t('common.help')}</summary>
        <p className="mt-2 max-w-prose text-xs text-muted-foreground">
          {t('pluginAccess.componentIndependence')}
        </p>
      </details>
      <ul className="space-y-2">
        {components.map((component) => (
          <li
            key={component.id}
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
          >
            <span>
              {component.kind} · {component.displayName} · @
              {component.namespace}/{component.slug}@{component.version}
            </span>
            {onUnlink && (
              <Button variant="outline" onClick={() => onUnlink(component.id)}>
                {t('pluginAccess.unlink')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
export function PluginProjectGovernance({
  project,
}: {
  project: PluginProject
}) {
  const { t } = useTranslation()
  const change = usePluginGovernance()
  const [reason, setReason] = useState('')
  const [visibility, setVisibility] = useState(project.visibility)
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">{t('pluginAccess.governance')}</h3>
      <p className="max-w-prose text-sm text-muted-foreground">
        {t('pluginAccess.externalCopies')}
      </p>
      <label className="block space-y-1 text-sm">
        {t('pluginAccess.reason')}
        <Textarea
          required
          maxLength={10000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        {[
          project.hidden ? 'SHOW' : 'HIDE',
          project.status === 'ARCHIVED' ? 'RESTORE' : 'ARCHIVE',
        ].map((action) => (
          <Button
            key={action}
            variant="outline"
            disabled={change.isPending || !reason.trim()}
            onClick={() =>
              change.mutate({
                action: 'govern',
                id: project.id,
                body: { action, reason },
              })
            }
          >
            {t(`pluginAccess.actions.${action}`)}
          </Button>
        ))}
      </div>
      {project.canManage && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            change.mutate({
              action: 'govern',
              id: project.id,
              body: { action: 'VISIBILITY', visibility, reason },
            })
          }}
        >
          <label className="flex items-center gap-2 text-sm">
            {t('pluginManagement.visibility')}
            <select
              className={selectClass}
              value={visibility}
              onChange={(e) => {
                const v = e.target.value
                if (v === 'PUBLIC' || v === 'PRIVATE' || v === 'NAMESPACE_ONLY')
                  setVisibility(v)
              }}
            >
              {['PRIVATE', 'NAMESPACE_ONLY', 'PUBLIC'].map((v) => (
                <option key={v} value={v}>
                  {t(`pluginManagement.visibilityValues.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="submit"
            variant="outline"
            disabled={change.isPending || !reason.trim()}
          >
            {t('pluginAccess.changeVisibility')}
          </Button>
        </form>
      )}
      {change.error && (
        <p role="alert" className="text-sm text-destructive">
          {change.error.message}
        </p>
      )}
    </section>
  )
}
export function PluginReleaseGovernance({
  release,
}: {
  release: PluginRelease
}) {
  const { t } = useTranslation()
  const change = usePluginGovernance()
  const [reason, setReason] = useState('')
  return (
    <div className="space-y-2 border-t pt-3">
      {release.status === 'PUBLISHED' && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            change.mutate({ action: 'yank', id: release.id, body: { reason } })
          }}
        >
          <label className="block space-y-1 text-sm">
            {t('pluginAccess.reason')}
            <Textarea
              required
              maxLength={10000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <Button
            type="submit"
            variant="destructive"
            disabled={change.isPending || !reason.trim()}
          >
            {t('pluginAccess.yank')}
          </Button>
          <p className="text-xs text-muted-foreground">
            {t('pluginAccess.externalCopies')}
          </p>
        </form>
      )}
      {release.yankReason && (
        <p className="whitespace-pre-wrap text-sm">
          {t('pluginAccess.yankedReason')}: {release.yankReason} (
          {release.yankedBy})
        </p>
      )}
      {change.error && (
        <p role="alert" className="text-sm text-destructive">
          {change.error.message}
        </p>
      )}
    </div>
  )
}
export function PluginComponentEditor({ project }: { project: PluginProject }) {
  const { t } = useTranslation()
  const components = usePluginComponents(project.id)
  const change = usePluginGovernance()
  const [kind, setKind] = useState('SKILL')
  const [namespace, setNamespace] = useState('')
  const [slug, setSlug] = useState('')
  const [version, setVersion] = useState('')
  function link(e: FormEvent) {
    e.preventDefault()
    change.mutate({
      action: 'link',
      id: project.id,
      body: { kind, namespace, slug, version },
    })
  }
  return (
    <div className="space-y-3">
      <PluginComponentList
        components={components.data ?? []}
        onUnlink={
          project.canManage
            ? (id) =>
                change.mutate({ action: 'unlink', id: project.id, linkId: id })
            : undefined
        }
      />
      {project.canManage && (
        <details><summary className="cursor-pointer text-sm font-medium">{t('pluginAccess.link')}</summary>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={link}>
          <label className="space-y-1 text-sm">
            {t('pluginAccess.componentKind')}
            <select
              className={`${selectClass} w-full`}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option>SKILL</option>
              <option>MCP</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            {t('pluginManagement.namespace')}
            <Input
              required
              value={namespace}
              onChange={(e) => setNamespace(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            {t('pluginManagement.slug')}
            <Input
              required
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            {t('pluginAccess.componentVersion')}
            <Input
              required
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
          </label>
          <Button type="submit" variant="outline" disabled={change.isPending}>
            {t('pluginAccess.link')}
          </Button>
        </form>
        </details>
      )}
      {components.error && <p role="alert">{components.error.message}</p>}
      {change.error && (
        <p role="alert" className="text-sm text-destructive">
          {change.error.message}
        </p>
      )}
    </div>
  )
}
