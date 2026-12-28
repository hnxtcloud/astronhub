import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/schema'
import { Input } from '@/shared/ui/input'
import { usePluginTargets, type PluginProject } from './plugin-api'

type Candidate = components['schemas']['ImportCandidateView']
type Selection = components['schemas']['ImportSelection']
type Target = Omit<Selection, 'candidateId'>
type Preview = components['schemas']['ImportPreviewView']
type Props = {
  preview: Preview
  selections: Selection[]
  onChange: (selections: Selection[]) => void
  projectId?: number
  visibility?: string
  locked: boolean
  imported: Set<string>
  offline?: boolean
}

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'
const runtimeLabels: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex', pi: 'Pi' }
const unavailable = (candidate: Candidate) => ['INVALID', 'CONFLICT', 'TARGET_UNAVAILABLE'].includes(candidate.status)

function groupCandidates(candidates: Candidate[], selections: Selection[]) {
  const groups = new Map<string, Candidate[]>()
  for (const candidate of candidates) {
    const key = candidate.nativeName && candidate.version
      ? JSON.stringify([candidate.directory, candidate.nativeName, candidate.version])
      : candidate.id
    const group = groups.get(key) ?? []
    group.push(candidate)
    groups.set(key, group)
  }
  // Preserve legacy drafts that deliberately sent different runtimes to different targets.
  return Array.from(groups.values()).flatMap(group => {
    const targets = new Set(selections.filter(s => group.some(c => c.id === s.candidateId))
      .map(s => s.projectId ?? s.slug))
    return targets.size > 1 ? group.map(candidate => [candidate]) : [group]
  })
}

export function PluginCandidateGroups(props: Props) {
  const { t } = useTranslation()
  const targets = usePluginTargets()
  const { preview, selections } = props
  const projects = (targets.data ?? []).filter(project => project.namespaceId === preview.namespaceId
    && project.status === 'ACTIVE' && (project.canManage || (preview.repository && project.canReview)))
  const groups = groupCandidates(preview.candidates, selections)
  const projectId = groups.length === 1 && projects.some(project => project.id === props.projectId) ? props.projectId : undefined
  return <>
    {targets.isPending && <p role="status" className="text-sm">{t('common.loading')}</p>}
    {targets.error && <p role="alert" className="text-sm text-destructive">{targets.error.message}</p>}
    {!groups.length && <p className="text-sm">{t('pluginImport.unrecognized')}</p>}
    {groups.map(group => <CandidateGroup key={group[0].id} {...props} candidates={group} projects={projects}
      locked={props.locked || (!!props.projectId && targets.isPending)} projectId={projectId}
      duplicateSlug={groups.some(([other]) => other.directory !== group[0].directory && other.suggestedSlug === group[0].suggestedSlug)} />)}
  </>
}

function CandidateGroup({ candidates, projects, selections, projectId, visibility, locked, imported, offline, onChange, duplicateSlug }: Props & {
  candidates: Candidate[]
  projects: PluginProject[]
  duplicateSlug: boolean
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState<Target>()
  const first = candidates[0]
  const name = first.nativeName ?? first.directory
  const ids = new Set(candidates.map(c => c.id))
  const selected = selections.find(s => ids.has(s.candidateId))
  // The server matches by slug when projectId is absent. Never merge separate repository directories by accident.
  const suggestedSlug = duplicateSlug ? '' : first.suggestedSlug
  const target: Target = selected ?? pending ?? { projectId, slug: suggestedSlug, visibility: 'PRIVATE' }
  const targetLocked = locked || candidates.some(candidate => imported.has(candidate.id))
  const selectedProject = projects.find(p => p.id === target.projectId)
  const targetVisibility = !offline && (visibility === 'PUBLIC' || visibility === 'NAMESPACE_ONLY' || visibility === 'PRIVATE')
    ? visibility : target.visibility
  function changeTarget(patch: Target) {
    const next = { projectId: target.projectId, slug: target.slug, visibility: targetVisibility, ...patch }
    setPending(next)
    if (selected) onChange(selections.map(s => ids.has(s.candidateId) ? { ...s, ...next } : s))
  }
  function toggle(candidate: Candidate, checked: boolean) {
    if (!checked) {
      setPending(target)
      onChange(selections.filter(s => s.candidateId !== candidate.id))
      return
    }
    onChange([...selections, { candidateId: candidate.id, projectId: target.projectId,
      slug: selectedProject?.slug ?? target.slug, visibility: targetVisibility }])
  }
  return <fieldset className="min-w-0 space-y-3 rounded-lg border p-4">
    <legend className="max-w-full break-all px-1 text-sm font-semibold">{name}{first.version && `@${first.version}`}</legend>
    {first.directory && first.directory !== name && (duplicateSlug || first.directory !== 'package') && <p className="break-all font-mono text-xs text-muted-foreground">{first.directory}</p>}
    {candidates.some(c => !unavailable(c)) && <div className="grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 space-y-1 text-sm">
        <span>{t('pluginImport.target')}</span>
        <select className={selectClass} disabled={targetLocked} value={target.projectId ?? ''}
          onChange={event => {
            const project = projects.find(p => p.id === Number(event.target.value))
            changeTarget({ projectId: project?.id, slug: project?.slug ?? suggestedSlug })
          }}>
          <option value="">{t('pluginImport.newProject')}</option>
          {projects.map(project => <option key={project.id} value={project.id}>{project.displayName} (@{project.namespace}/{project.slug})</option>)}
          {target.projectId && !selectedProject && <option value={target.projectId}>{t('pluginImport.status.TARGET_UNAVAILABLE')} (#{target.projectId})</option>}
        </select>
      </label>
      {!target.projectId && <>
        <label className="min-w-0 space-y-1 text-sm"><span>{t('pluginImport.slug')}</span>
          <Input required maxLength={64} value={target.slug ?? ''} disabled={targetLocked} onChange={e => changeTarget({ slug: e.target.value })} />
        </label>
        {offline && <label className="min-w-0 space-y-1 text-sm"><span>{t('pluginManagement.visibility')}</span>
          <select className={selectClass} value={targetVisibility} disabled={targetLocked}
            onChange={e => changeTarget({ visibility: e.target.value as Selection['visibility'] })}>
            {(['PRIVATE', 'NAMESPACE_ONLY', 'PUBLIC'] as const).map(value => <option key={value} value={value}>{t(`pluginManagement.visibilityValues.${value}`)}</option>)}
          </select>
        </label>}
      </>}
    </div>}
    <div className="divide-y border-t">{candidates.map(candidate => {
      const runtime = runtimeLabels[candidate.runtime] ?? candidate.runtime
      return <div key={candidate.id} className="space-y-2 py-3 text-sm last:pb-0">
        <label className="flex min-h-6 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
          <input type="checkbox" className="size-4 accent-primary"
            aria-label={t('pluginImport.select', { name: [name, duplicateSlug && candidate.directory, candidates.length > 1 && runtime].filter(Boolean).join(' · ') })}
            checked={selections.some(s => s.candidateId === candidate.id)}
            disabled={locked || imported.has(candidate.id) || unavailable(candidate)}
            onChange={e => toggle(candidate, e.target.checked)} />
          <span className="font-medium">{runtime}</span>
          <span className="text-muted-foreground">{t(`pluginImport.status.${candidate.status}`)}</span>
        </label>
        {candidate.error && <p role="alert" className="text-destructive">{t(`pluginImport.validation.${candidate.error}`, { defaultValue: t('pluginImport.status.INVALID') })}</p>}
        {offline && (candidate.inventoryJson || candidate.manifestJson) && <details>
          <summary className="cursor-pointer text-muted-foreground">{t('pluginImport.evidence')}</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-3 text-xs">{candidate.inventoryJson}{'\n'}{candidate.manifestJson}</pre>
        </details>}
      </div>
    })}</div>
  </fieldset>
}
