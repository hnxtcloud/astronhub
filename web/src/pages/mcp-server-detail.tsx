import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Copy } from 'lucide-react'
import { catalogReturnPath } from '@/features/catalog-search/catalog-path'
import { withBasePath } from '@/shared/lib/base-path'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { ShareLinkButton } from '@/shared/components/share-link-button'
import { ApiError } from '@/api/client'
import { useMcpServerDetail, type McpConnectionProfile } from '@/features/mcp/mcp-api'
import { buildMcpClientConfiguration } from '@/features/mcp/connection-configuration'
import { copyToClipboard } from '@/shared/lib/clipboard'
import { LocalPackageInstall } from '@/features/mcp/local-package-install'
import { Button } from '@/shared/ui/button'

export function McpServerDetailPage() {
  const { namespace = '', slug = '' } = useParams({ strict: false })
  const { t } = useTranslation()
  const query = useMcpServerDetail(namespace, slug)
  const [selectedKey, setSelectedKey] = useState('')
  const profiles = query.data?.configuration.profiles ?? []
  const selected = profiles.find(profile => profile.profileKey === selectedKey) ?? profiles[0]
  const unavailable = query.error instanceof ApiError && [403, 404].includes(query.error.status)

  return (
    <div className="mx-auto max-w-[1480px] space-y-6 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={withBasePath(catalogReturnPath('/mcp-servers'))} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden />{t('skillDetail.back')}
        </a>
        {!query.isError && query.data && <ShareLinkButton />}
      </div>
      {query.isLoading && <p role="status">{t('common.loading')}</p>}
      {query.isError && (
        <div role="alert" className="space-y-3 rounded-md border p-5">
          <h1 className="text-xl font-semibold">{t(unavailable ? 'mcpDetail.unavailable' : 'mcpDetail.error')}</h1>
          {!unavailable && <Button onClick={() => void query.refetch()}>{t('mcpDetail.retry')}</Button>}
        </div>
      )}
      {!query.isError && query.data && (
        <>
          <header className="flex items-start gap-4 rounded-2xl border bg-card p-4 sm:gap-6 sm:p-6">
            <ApplicationIcon type="MCP" slug={slug} size="detail" />
            <div className="min-w-0 space-y-2">
              <p className="break-all font-mono text-sm text-muted-foreground">{query.data.entry.coordinate}</p>
              <h1 className="text-xl font-semibold">{query.data.entry.displayName}</h1>
              <p className="max-w-[70ch] whitespace-pre-wrap leading-7 text-muted-foreground">{query.data.entry.summary}</p>
              <p className="text-sm text-muted-foreground">{t('mcpDetail.revision', { revision: query.data.configuration.revision })}</p>
            </div>
          </header>
          {query.data.configuration.localPackage && query.data.configuration.revision
            ? <LocalPackageInstall namespace={namespace} slug={slug} revision={query.data.configuration.revision}
                key={`${namespace}/${slug}@${query.data.configuration.revision}`} manifest={query.data.configuration.localPackage} />
            : <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="space-y-4 rounded-lg border bg-card p-5">
              {query.data.configuration.description && <p className="max-w-[70ch] whitespace-pre-wrap leading-7">{query.data.configuration.description}</p>}

              <h2 id="mcp-profiles-title" className="text-xl font-semibold">{t('mcpDetail.profiles')}</h2>
              <details className="text-sm text-muted-foreground">
                <summary className="cursor-pointer">{t('common.help')}</summary>
                <p className="mt-2 max-w-[70ch] leading-6">{t('mcpDetail.templateHint')}</p>
              </details>
              {!profiles.length && <p>{t('mcpDetail.empty')}</p>}
              {profiles.map(profile => (
                <button key={profile.profileKey} aria-pressed={profile === selected}
                  onClick={() => setSelectedKey(profile.profileKey ?? '')}
                  className="block w-full rounded-md border p-3 text-left hover:border-primary aria-pressed:border-primary aria-pressed:bg-secondary aria-pressed:text-primary">
                  {profile.displayName ?? profile.profileKey} · {t(`mcpDetail.transports.${profile.transportType}`)}
                </button>
              ))}
            </div>
            {selected && <ConnectionProfile key={`${slug}-${query.data.configuration.revision}-${selected.profileKey}`} profile={selected} serverName={slug} />}
          </div>}
        </>
      )}
    </div>
  )
}

function ConnectionProfile({ profile, serverName }: { profile: McpConnectionProfile; serverName: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const configuration = buildMcpClientConfiguration(profile, serverName)
  async function copy() {
    if (!configuration) return
    setCopied(false)
    setCopyError(false)
    try { await copyToClipboard(configuration); setCopied(true) }
    catch { setCopyError(true) }
  }

  return (
    <article className="min-w-0 space-y-4 rounded-lg border bg-card p-5" aria-label={profile.displayName ?? profile.profileKey}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold">{profile.displayName ?? profile.profileKey}</h3>
          <p className="text-sm text-muted-foreground">{t(`mcpDetail.transports.${profile.transportType}`)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="text-sm text-muted-foreground">{copied ? t('mcpDetail.copied') : ''}</span>
          <Button onClick={() => void copy()} disabled={!configuration}>
            <Copy className="h-4 w-4" aria-hidden />{t('mcpDetail.copy')}
          </Button>
        </div>
      </div>
      {copyError && <p role="alert" className="text-sm text-destructive">{t('mcpDetail.copyError')}</p>}
      {!configuration && <p className="text-sm text-muted-foreground">{t('mcpDetail.manualConfiguration')}</p>}
      <pre className="max-w-full overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-4 text-sm leading-6" aria-label={t('mcpDetail.configuration')}><code>{configuration ?? JSON.stringify({
        transport: profile.transportType, endpoint: profile.endpointTemplate, command: profile.commandTemplate, arguments: profile.arguments,
      }, null, 2)}</code></pre>
      {(profile.variables?.length ?? 0) > 0 && (
        <div className="space-y-3">
          <h4 className="font-medium">{t('mcpDetail.variables')}</h4>
          <dl className="space-y-4 text-sm">
            {profile.variables?.map(variable => (
              <div key={variable.name} className="space-y-1">
                <dt className="flex flex-wrap items-center gap-3">
                  <code>{variable.name}</code>
                  <span className="text-muted-foreground">{t(variable.required ? 'mcpDetail.required' : 'mcpDetail.optional')}</span>
                  {variable.secret && <span className="text-muted-foreground">{t('mcpDetail.secret')}</span>}
                </dt>
                <dd className="max-w-[70ch] space-y-1 text-muted-foreground">
                  {variable.description && <p>{variable.description}</p>}
                  {!variable.secret && variable.defaultValue != null && <p>{t('mcpDetail.defaultValue', { value: variable.defaultValue })}</p>}
                  {variable.validationHint && <p>{variable.validationHint}</p>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </article>
  )
}
