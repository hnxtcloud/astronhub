import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { withBasePath } from '@/shared/lib/base-path'
import { useMyNamespaces } from '@/shared/hooks/use-namespace-queries'
import { useInspectMcpPackage, useMcpEntry, useSubmitMcpPublication, type McpEntryInput, type PackageUpload } from './mcp-management-api'

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const managementPath = '/dashboard/mcp-servers'
const credentialName = /(?:key|token|secret|password|credential|authorization)/i
const variablePattern = /\$\{([A-Za-z_][A-Za-z0-9_]{0,63})\}/g

function makeSlug(value: string) {
  return value.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{So}]+/gu, '-').slice(0, 64).replace(/^-|-$/g, '')
}

function registryIdentity(source: string) {
  try {
    const document = JSON.parse(source) as { name?: unknown; title?: unknown } | null
    if (typeof document?.name !== 'string' || !document.name.trim()) return null
    const leaf = document.name.trim().split('/').at(-1) ?? ''
    const title = typeof document.title === 'string' ? document.title.trim() : ''
    return { name: (title || leaf).slice(0, 200), slug: makeSlug(leaf) }
  } catch {
    return null
  }
}

function remoteProfile(endpoint: string, displayName: string): NonNullable<McpEntryInput['profiles']>[number] | null {
  const variables = [...new Set(Array.from(endpoint.matchAll(variablePattern), match => match[1]))]
  try {
    const url = new URL(endpoint.replaceAll(variablePattern, 'placeholder'))
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    const original = new URL(endpoint)
    const containsCredential = [...original.searchParams].some(([key, value]) =>
      credentialName.test(key) && !/^\$\{[A-Za-z_][A-Za-z0-9_]{0,63}\}$/.test(value))
    if (containsCredential) return null
  } catch {
    return null
  }
  return {
    profileKey: 'remote',
    displayName,
    transportType: 'STREAMABLE_HTTP',
    endpointTemplate: endpoint,
    variables: variables.map(name => ({ name, required: true, secret: credentialName.test(name) })),
  }
}

export function McpPublication({ entryId }: { entryId?: number }) {
  const { t } = useTranslation()
  const namespaces = useMyNamespaces()
  const entry = useMcpEntry(entryId ?? null)
  const submission = useSubmitMcpPublication()
  const receipt = useRef<HTMLElement>(null)
  const [mode, setMode] = useState<'url' | 'json' | 'package'>('url')
  const [upload, setUpload] = useState<PackageUpload>({ files: [], entrypoint: '' })
  const inspection = useInspectMcpPackage()
  const manifest = inspection.data
  const missing = manifest?.missingDependencies ?? []
  const packageReady = Boolean(manifest && !missing.length)
  function updateUpload(input: PackageUpload) {
    setUpload(input)
    setError('')
    inspection.reset()
    submission.reset()
    if (input.files.length) inspection.mutate(input)
  }
  const [endpoint, setEndpoint] = useState('')
  const [serverJson, setServerJson] = useState('')
  const [namespaceId, setNamespaceId] = useState<number>()
  const [name, setName] = useState<string>()
  const [slug, setSlug] = useState<string>()
  const [visibility, setVisibility] = useState<NonNullable<McpEntryInput['visibility']>>('PRIVATE')
  const [error, setError] = useState('')
  const activeNamespaces = namespaces.data?.filter(namespace => namespace.status === 'ACTIVE') ?? []
  const targetNamespace = namespaceId ?? (activeNamespaces.length === 1 ? activeNamespaces[0].id : undefined)
  const identity = mode === 'json' ? registryIdentity(serverJson)
    : mode === 'package' && manifest ? { name: manifest.displayName, slug: manifest.slug } : null
  const displayName = name ?? identity?.name ?? ''
  const entrySlug = slug ?? identity?.slug ?? makeSlug(displayName)
  const hasActiveDraft = entry.data?.revisions.some(revision => ['DRAFT', 'PENDING_REVIEW'].includes(revision.status))
  const entryPath = withBasePath(`${managementPath}${entryId ? `?entryId=${entryId}` : ''}`)
  useEffect(() => {
    if (!submission.isSuccess) return
    receipt.current?.focus({ preventScroll: true })
    receipt.current?.scrollIntoView({ block: 'center' })
  }, [submission.isSuccess])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (submission.isPending) return
    setError('')
    if (mode === 'package') {
      if (!packageReady) return
      if (entryId) submission.mutate({ ...upload, entryId })
      else if (targetNamespace && displayName.trim() && entrySlug.trim().length >= 2) {
        submission.mutate({ ...upload, entry: {
          namespaceId: targetNamespace, slug: entrySlug.trim(), displayName: displayName.trim(), visibility,
        } })
      } else setError(t('publication.mcp.identityRequired'))
      return
    }
    const connection: Pick<McpEntryInput, 'serverJson' | 'profiles'> = {}
    if (mode === 'json') {
      if (!identity || serverJson.length > 200000) {
        setError(t('publication.mcp.jsonInvalid'))
        return
      }
      connection.serverJson = serverJson.trim()
    } else {
      const profile = remoteProfile(endpoint.trim(), t('publication.mcp.remote'))
      if (!profile) {
        setError(t('publication.mcp.urlInvalid'))
        return
      }
      connection.profiles = [profile]
    }
    if (entryId) {
      if (!entry.data?.canManage || hasActiveDraft) return
      submission.mutate({ entryId, revision: connection })
      return
    }
    if (!targetNamespace || !displayName.trim() || entrySlug.trim().length < 2) {
      setError(t('publication.mcp.identityRequired'))
      return
    }
    submission.mutate({ entry: {
      namespaceId: targetNamespace, slug: entrySlug.trim(), displayName: displayName.trim(), visibility, ...connection,
    } })
  }

  if (submission.isSuccess) {
    return <section ref={receipt} tabIndex={-1} aria-labelledby="mcp-publication-result" className="space-y-4 rounded-xl border p-6">
      <p id="mcp-publication-result" role="status" className="font-medium">{t('publication.mcp.submitted')}</p>
      <a className="text-sm font-medium text-primary hover:underline" href={withBasePath(`${managementPath}?entryId=${submission.data}`)}>
        {t('publication.viewContent')}
      </a>
      {!entryId && <Button type="button" variant="outline" className="ml-4" onClick={() => {
        updateUpload({ files: [], entrypoint: '' }); setEndpoint(''); setServerJson(''); setName(undefined); setSlug(undefined)
      }}>{t('publication.new')}</Button>}
    </section>
  }
  if (entryId && entry.isPending) return <p role="status">{t('common.loading')}</p>
  if (entry.error) return <p role="alert" className="text-sm text-destructive">{entry.error.message}</p>
  if (entryId && (!entry.data?.canManage || hasActiveDraft)) return <section className="space-y-3 rounded-xl border p-6">
    <p>{t(hasActiveDraft ? 'publication.mcp.activeDraft' : 'publication.mcp.unavailable')}</p>
    <a className="text-sm font-medium text-primary hover:underline" href={entryPath}>{t('publication.manage')}</a>
  </section>

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">{entry.data ? entry.data.displayName : t('publication.mcp.heading')}</h2>
      <a className="text-sm font-medium text-primary hover:underline" href={entryPath}>{t('publication.mcp.manage')}</a>
    </div>
    <form className="space-y-5 rounded-xl border p-5 sm:p-6" onSubmit={submit} aria-busy={submission.isPending}>
      <fieldset className="min-w-0 space-y-5" disabled={submission.isPending}>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('publication.mcp.connection')}>
          {(['url', 'json', 'package'] as const).map(value => <Button key={value} type="button" size="sm"
            variant={value === mode ? 'secondary' : 'ghost'} aria-pressed={value === mode}
            onClick={() => {
              if (value !== mode && mode === 'package') updateUpload({ files: [], entrypoint: '' })
              setMode(value)
              setError('')
              submission.reset()
            }}>{t(`publication.mcp.${value}`)}</Button>)}
        </div>
        {mode === 'package' ? <div className="min-w-0 space-y-4 text-sm">
          <label className="block space-y-2">
            <span className="font-medium">{t('publication.mcp.mainFile')}</span>
            <Input type="file" required accept=".tar,.tgz,.tar.gz,.whl,.zip,.exe"
              onChange={event => updateUpload({ files: Array.from(event.target.files ?? []), entrypoint: '' })} />
          </label>
          <p className="text-xs text-muted-foreground">{t('publication.mcp.packageHint')}</p>
          {upload.files[0] && <>
            {!/\.(exe|zip)$/i.test(upload.files[0].name) && <label key={upload.files[0].name} className="block space-y-2">
              <span className="font-medium">{t('publication.mcp.dependencies')}</span>
              <Input type="file" multiple accept=".tar,.tgz,.tar.gz,.whl"
                onChange={event => updateUpload({ ...upload, files: [upload.files[0], ...Array.from(event.target.files ?? [])] })} />
            </label>}
            <div className="flex items-end gap-2">
              <label className="min-w-0 flex-1 space-y-2">
                <span>{t('publication.mcp.entrypoint')}</span>
                <Input value={upload.entrypoint} placeholder={manifest?.entrypoint ?? t('publication.mcp.auto')}
                  onChange={event => { inspection.reset(); setUpload({ ...upload, entrypoint: event.target.value }) }} />
              </label>
              <Button type="button" variant="outline" disabled={inspection.isPending}
                onClick={() => updateUpload(upload)}>{t('publication.mcp.inspect')}</Button>
            </div>
          </>}
          {inspection.isPending && <p role="status">{t('publication.mcp.inspecting')}</p>}
          {inspection.error && <p role="alert" className="text-destructive">{inspection.error.message}</p>}
          {manifest && <div className="space-y-2 rounded-lg border p-4 [overflow-wrap:anywhere]">
            <p className="font-medium">{manifest.kind} · {manifest.entrypoint} {manifest.supportedPlatforms?.join(', ')}</p>
            {manifest.files?.map(file => <p className="font-mono text-xs" key={file.sha256}>{file.fileName}</p>)}
            {missing.length > 0 && <div role="alert" className="text-destructive">
              <p>{t('publication.mcp.missing')}</p>
              <ul>{missing.map(item => <li className="font-mono text-xs" key={item}>{item}</li>)}</ul>
            </div>}
          </div>}
        </div> : mode === 'url' ? <label className="block space-y-2 text-sm">
          <span className="font-medium">{t('publication.mcp.url')}</span>
          <Input required maxLength={2000} inputMode="url" placeholder="https://example.com/mcp" value={endpoint}
            onChange={event => setEndpoint(event.target.value)} aria-describedby="mcp-url-hint" />
          <span id="mcp-url-hint" className="block text-xs text-muted-foreground">{t('publication.mcp.urlHint')}</span>
        </label> : <div className="space-y-2">
          <label className="block space-y-2 text-sm"><span className="font-medium">server.json</span>
            <Textarea required maxLength={200000} rows={6} className="font-mono" spellCheck={false} value={serverJson}
              onChange={event => setServerJson(event.target.value)} aria-describedby="mcp-json-hint" />
          </label>
          <input type="file" accept=".json,application/json" aria-label={t('mcpManagement.uploadServerJson')}
            className="block w-full min-w-0 text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-2"
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              setError('')
              if (file.size > 800000) {
                setError(t('publication.mcp.jsonInvalid'))
                return
              }
              void file.text().then(contents => {
                if (contents.length <= 200000) setServerJson(contents)
                else setError(t('publication.mcp.jsonInvalid'))
              }).catch(() => setError(t('publication.mcp.jsonInvalid')))
            }} />
          <p id="mcp-json-hint" className="text-xs text-muted-foreground">{t('publication.mcp.jsonHint')}</p>
        </div>}
        {!entryId && <>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-2 text-sm"><span className="font-medium">{t('mcpManagement.displayName')}</span>
              <Input required maxLength={200} value={displayName} onChange={event => setName(event.target.value)} />
            </label>
            <label className="block space-y-2 text-sm"><span className="font-medium">{t('mcpManagement.namespace')}</span>
              <select required className={selectClass} value={targetNamespace ?? ''} onChange={event => setNamespaceId(Number(event.target.value))}>
                <option value="">{t('mcpManagement.selectNamespace')}</option>
                {activeNamespaces.map(namespace => <option key={namespace.id} value={namespace.id}>{namespace.displayName} (@{namespace.slug})</option>)}
              </select>
            </label>
          </div>
          {namespaces.isPending && <p role="status" className="text-sm text-muted-foreground">{t('common.loading')}</p>}
          {namespaces.error && <p role="alert" className="text-sm text-destructive">{namespaces.error.message}</p>}
          {namespaces.isSuccess && activeNamespaces.length === 0 && <p className="text-sm text-muted-foreground">{t('publication.mcp.noNamespace')}</p>}
          <details open>
            <summary className="cursor-pointer text-sm font-medium">{t('publication.mcp.settings')}</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <label className="block space-y-2 text-sm"><span className="font-medium">{t('mcpManagement.slug')}</span>
                <Input maxLength={64} value={entrySlug} onChange={event => setSlug(event.target.value)} />
              </label>
              <label className="block space-y-2 text-sm"><span className="font-medium">{t('mcpManagement.visibility')}</span>
                <select className={selectClass} value={visibility} onChange={event => {
                  const value = event.target.value
                  if (value === 'PRIVATE' || value === 'NAMESPACE_ONLY' || value === 'PUBLIC') setVisibility(value)
                }}>
                  {(['PRIVATE', 'NAMESPACE_ONLY', 'PUBLIC'] as const).map(value =>
                    <option key={value} value={value}>{t(`mcpManagement.visibilityValues.${value}`)}</option>)}
                </select>
              </label>
            </div>
          </details>
        </>}
      </fieldset>
      {(error || submission.error) && <p role="alert" className="text-sm text-destructive">{error || submission.error?.message}</p>}
      <Button type="submit" disabled={submission.isPending || (!entryId && !targetNamespace) || (mode === 'package' && !packageReady)}>
        {t(submission.isPending ? 'publication.processing' : 'mcpManagement.submit')}
      </Button>
    </form>
  </section>
}
