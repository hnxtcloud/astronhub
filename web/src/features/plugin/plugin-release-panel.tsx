import { useState, type FormEvent } from 'react'
import { ChevronDown, Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { withBasePath } from '@/shared/lib/base-path'
import { formatLocalDateTime } from '@/shared/lib/date-time'
import { toast } from '@/shared/lib/toast'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { PluginFileBrowser, PluginReleaseGovernance } from './plugin-access'
import { usePluginCommand, type PluginCommandBody, type PluginRelease } from './plugin-api'
import { PluginGitEvidencePanel } from './plugin-git-publication'
import { PluginNpmReleasePanel } from './plugin-npm-publication'
import { PluginRecoveryPanel } from './plugin-recovery'

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const hosts: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex', pi: 'Pi' }

interface PluginReleasePanelProps {
  release: PluginRelease
  autoOpen: boolean
  canManage: boolean
  canReview: boolean
  canGovern: boolean
  direct: boolean
}

export function PluginReleasePanel({ release, autoOpen, ...permissions }: PluginReleasePanelProps) {
  const { t, i18n } = useTranslation()
  // Defer file and channel queries for unopened history. Keep forms mounted after opening.
  const [visited, setVisited] = useState(false)
  const review = release.reviews[0]
  const publication = release.publication
  const pending = release.status === 'PENDING_REVIEW' && !publication
  const status = publication && release.status === 'PENDING_REVIEW'
    ? t(`pluginManagement.publication.${publication.status}`)
    : t(`pluginManagement.status.${release.status}`)
  const evidence = new Map<string, string[]>()
  for (const distribution of release.distributions) {
    const label = [distribution.compatibilityEvidence, distribution.securityAssessment]
      .filter(Boolean).map(value => t(`pluginManagement.evidence.${value}`)).join(' · ')
    const group = evidence.get(label) ?? []
    group.push(hosts[distribution.runtimeKey] ?? distribution.runtimeKey)
    evidence.set(label, group)
  }
  return <article className="min-w-0 rounded-lg border bg-card">
    <details open={autoOpen} className="group/release" onToggle={e => { if (e.currentTarget.open) setVisited(true) }}>
      <summary className="flex cursor-pointer list-none items-start gap-3 rounded-lg p-4 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 space-y-2">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold">{/^v/i.test(release.version) ? release.version : 'v' + release.version}</span>
            <span className={cn('rounded px-2 py-0.5 text-xs font-medium', pending ? 'bg-secondary text-primary' : 'bg-muted text-muted-foreground',
              (release.status === 'REJECTED' || publication?.status === 'FAILED') && 'bg-destructive/10 text-destructive')}>
              {status}
            </span>
            <time className="text-xs text-muted-foreground sm:ml-auto" dateTime={release.createdAt}>
              {formatLocalDateTime(release.createdAt, i18n.language)}
            </time>
          </span>
          {Array.from(evidence, ([label, names]) => <span className="flex flex-wrap items-baseline gap-x-3 text-sm" key={label}>
            <span className="font-medium">{names.join(' · ')}</span>
            <span className="text-xs text-muted-foreground">{label}</span>
          </span>)}
          {review && <span className="block text-xs text-muted-foreground">
            {review.reviewerId} · {t(`pluginManagement.decisions.${review.decision}`)} · {formatLocalDateTime(review.createdAt, i18n.language)} · {t(`pluginManagement.testResult.${review.runtimeTestResult}`)}
          </span>}
        </span>
        <ChevronDown aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground group-open/release:rotate-180" />
      </summary>
      {(autoOpen || visited) && <ReleaseDetails release={release} {...permissions} />}
    </details>
  </article>
}

function ReleaseDetails({ release, canManage, canReview, canGovern, direct }: Omit<PluginReleasePanelProps, 'autoOpen'>) {
  const { t, i18n } = useTranslation()
  const command = usePluginCommand()
  const [archive, setArchive] = useState<File | null>(null)
  const [notes, setNotes] = useState('')
  const [testResult, setTestResult] = useState('UNKNOWN')
  const [environment, setEnvironment] = useState('')
  const [editedNotes, setEditedNotes] = useState<string>()
  const changelog = editedNotes ?? release.changelog ?? ''
  const draft = release.status === 'DRAFT'
  const reviewable = release.status === 'PENDING_REVIEW' && !release.publication
  const available = release.availableNativeChannels
  const required = release.publication?.requiredChannels.split(',') ?? []
  const hasPi = release.distributions.some(d => d.runtimeKey === 'pi')
  const reviewBody = { notes, runtimeTestResult: testResult, testEnvironment: environment || undefined }
  const dirty = draft && canManage && changelog !== (release.changelog ?? '')
  const save = { path: `/releases/${release.id}`, method: 'PATCH' as const, body: { changelog } }
  async function action(name: 'approve' | 'direct-publish' | 'reject' | 'submit', body?: PluginCommandBody) {
    try {
      if (dirty) {
        await command.mutateAsync(save)
        setEditedNotes(undefined)
      }
      await command.mutateAsync({ path: `/releases/${release.id}/${name}`, body })
    } catch {
      // The mutation error is shown next to the failed step. Keep the edited notes.
      return
    }
    if (name === 'approve' || name === 'reject') {
      const decision = name === 'approve' ? 'APPROVED' : 'REJECTED'
      toast.success(`${release.version} · ${t(`pluginManagement.decisions.${decision}`)}`)
    }
  }
  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!available) return
    const form = new FormData(event.currentTarget)
    const nativeChannels = available.filter(channel => form.has(channel))
    void action(draft ? 'direct-publish' : 'approve', { ...reviewBody, nativeChannels })
  }
  return <div className="space-y-4 border-t p-4">
    {release.publication && <p className="text-sm" role="status">{t(`pluginManagement.publication.${release.publication.status}`)}
      <span className="ml-2 text-muted-foreground">{release.publication.completedChannels || '0'} / {release.publication.requiredChannels}</span></p>}
    {release.changelog && !draft && <p className="whitespace-pre-wrap text-sm">{release.changelog}</p>}
    {draft && canManage && <>
      <label className="block space-y-1 text-sm">{t('pluginManagement.changelog')}
        <Textarea disabled={command.isPending} maxLength={30000} value={changelog}
          onChange={e => setEditedNotes(e.target.value === (release.changelog ?? '') ? undefined : e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" disabled={!dirty || command.isPending}
          onClick={() => command.mutate(save, { onSuccess: () => setEditedNotes(undefined) })}>{t('pluginManagement.saveDraft')}</Button>
        {dirty && <span className="text-xs text-muted-foreground">{t('pluginManagement.unsaved')}</span>}
      </div>
      {command.error && command.variables?.method === 'PATCH' && <p role="alert" className="text-sm text-destructive">{command.error.message}</p>}
      {release.distributions.length === 0 && <form className="space-y-2" onSubmit={e => { e.preventDefault(); if (archive) command.mutate({ path: `/releases/${release.id}/archive`, archive }) }}>
        <label className="block space-y-1 text-sm">{t('pluginManagement.archive')}<Input type="file" accept=".zip,application/zip" required onChange={e => setArchive(e.target.files?.[0] ?? null)} /></label>
        <p className="max-w-prose text-xs text-muted-foreground">{t('pluginManagement.archiveHelp')}</p>
        <Button type="submit" disabled={!archive || command.isPending}>{t('pluginManagement.importArchive')}</Button>
      </form>}
    </>}
    {release.distributions.map(distribution => <div key={distribution.id} className="space-y-2 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{hosts[distribution.runtimeKey] ?? distribution.runtimeKey} · {distribution.nativeName}@{distribution.nativeVersion}</p>
        <a className="inline-flex min-h-6 items-center gap-1 text-primary hover:underline" href={withBasePath(`/api/v1/plugin-management/releases/${release.id}/${release.status === 'PUBLISHED' ? 'download' : 'archive'}?runtime=${encodeURIComponent(distribution.runtimeKey)}`)}>
          <Download aria-hidden="true" className="size-4" />
          {t('pluginManagement.downloadRuntime', { runtime: hosts[distribution.runtimeKey] ?? distribution.runtimeKey, format: distribution.runtimeKey === 'pi' ? 'TGZ' : 'ZIP' })}
        </a>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 [&>details]:min-w-0 [&>details[open]]:w-full [&_summary]:min-h-6">
        <details><summary className="cursor-pointer">{t('pluginManagement.inspectEvidence')}</summary>
          <p className="mt-2 break-all font-mono text-xs">SHA256 {distribution.sha256}</p>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-3 text-xs">{distribution.manifestJson}{'\n'}{distribution.inventoryJson}</pre></details>
        <PluginFileBrowser path={`/api/v1/plugin-management/releases/${release.id}`} runtime={distribution.runtimeKey} />
      </div>
    </div>)}
    {draft && canManage && <Button disabled={command.isPending || release.distributions.length === 0} onClick={() => action('submit')}>{t('pluginManagement.submit')}</Button>}
    {canReview && (reviewable || (draft && direct)) && <form className="space-y-3 border-t pt-4" onSubmit={approve}>
      <label className="block space-y-1 text-sm">{t('pluginManagement.reviewNotes')}<Textarea required maxLength={10000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      <label className="block space-y-1 text-sm">{t('pluginManagement.runtimeTest')}<select className={selectClass} value={testResult} onChange={e => setTestResult(e.target.value)}>
        {['UNKNOWN', 'PASSED', 'FAILED'].map(value => <option key={value} value={value}>{t(`pluginManagement.testResult.${value}`)}</option>)}
      </select></label>
      {testResult !== 'UNKNOWN' && <label className="block space-y-1 text-sm">{t('pluginManagement.testEnvironment')}<Input required maxLength={10000} value={environment} onChange={e => setEnvironment(e.target.value)} /></label>}
      {available ? <fieldset className="space-y-2 text-sm" disabled={command.isPending}>
        <legend className="font-medium">{t('pluginManagement.channels.title')}</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked disabled />
          {t('pluginManagement.channels.HOSTED')}
        </label>
        {available.map(channel => <label key={channel} className="flex items-center gap-2">
          <input type="checkbox" name={channel} className="accent-primary" />
          {t(`pluginManagement.channels.${channel}`)}
        </label>)}
        {available.length > 0 && <p className="text-xs text-muted-foreground">{t('pluginManagement.channels.hint')}</p>}
      </fieldset> : <p role="alert" className="text-sm text-destructive">{t('pluginManagement.channels.unavailable')}</p>}
      <div className="flex flex-wrap gap-2"><Button type="submit" className="max-w-full whitespace-normal" disabled={!available || command.isPending || release.distributions.length === 0 || !notes.trim() || (testResult !== 'UNKNOWN' && !environment.trim())}>{t(draft ? 'pluginManagement.directApprove' : 'pluginManagement.approve')}</Button>
        {reviewable && <Button type="button" variant="destructive" disabled={command.isPending || !notes.trim() || (testResult !== 'UNKNOWN' && !environment.trim())} onClick={() => action('reject', reviewBody)}>{t('pluginManagement.reject')}</Button>}</div>
    </form>}
    {hasPi && <PluginNpmReleasePanel releaseId={release.id} canManage={canManage} draft={draft && available?.includes('NPM')} />}
    <PluginRecoveryPanel releaseId={release.id} canReview={canReview} approved={release.publication != null} />
    {required.includes('GIT') && <PluginGitEvidencePanel releaseId={release.id} approved completed={release.publication?.status === 'SUCCEEDED'} />}
    {release.reviews.map((review, index) => <div key={index} className="space-y-1 border-t pt-3 text-sm">
      <p className="font-medium">{review.reviewerId} · {t(`pluginManagement.decisions.${review.decision}`)} · {formatLocalDateTime(review.createdAt, i18n.language)}</p>
      <p className="whitespace-pre-wrap">{review.notes}</p>
      <p className="whitespace-pre-wrap text-muted-foreground">{t(`pluginManagement.testResult.${review.runtimeTestResult}`)}{review.testEnvironment ? ` (${review.testEnvironment})` : ''}</p>
    </div>)}
    {canGovern && <PluginReleaseGovernance release={release} />}
    {command.isPending && <p role="status" className="text-sm">{t('common.loading')}</p>}
    {command.error && command.variables?.method !== 'PATCH' && <p role="alert" className="text-sm text-destructive">{command.error.message}</p>}
  </div>
}
