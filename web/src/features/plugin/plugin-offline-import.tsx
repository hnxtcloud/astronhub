import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fetchJson, getCsrfHeaders } from '@/api/client'
import type { components } from '@/api/generated/schema'
import { formatLocalDateTime } from '@/shared/lib/date-time'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { PluginCandidateGroups } from './plugin-candidate-groups'

type ImportLimits = components['schemas']['PluginImportLimits']
type ImportPreview = components['schemas']['ImportPreviewView']
type ImportResults = components['schemas']['ImportResultsView']
type Selection = components['schemas']['ImportSelection']
const base = '/api/v1/plugin-management'
const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'

export function PluginOfflineImportPanel({ reviewer, namespaces, projectId, namespaceId, embedded }: {
  reviewer: boolean
  namespaces: Array<{ id: number; displayName: string; status: string }>
  projectId?: number
  namespaceId?: number
  embedded?: boolean
}) {
  const { t, i18n } = useTranslation()
  const queries = useQueryClient()
  const [chosenNamespace, setNamespace] = useState<string>()
  const namespace = chosenNamespace ?? String(namespaceId ?? '')
  const [repository, setRepository] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportPreview>()
  const [selected, setSelected] = useState<Selection[]>([])
  const [results, setResults] = useState<ImportResults['results']>([])
  const imported = new Set(results.filter(r => r.status === 'IMPORTED' || r.status === 'IDENTICAL').map(r => r.candidateId))
  const pending = selected.filter(s => !imported.has(s.candidateId))
  const limits = useQuery({ queryKey: ['plugin-import', 'limits'], queryFn: () => fetchJson<ImportLimits>(`${base}/import-settings`) })
  const upload = useMutation({
    mutationFn: () => fetchJson<ImportPreview>(`${base}/imports?namespaceId=${encodeURIComponent(namespace)}&format=${file?.name.toLowerCase().endsWith('.zip') ? 'ZIP' : 'TGZ'}&repository=${repository}`, {
      method: 'POST', headers: getCsrfHeaders({ 'Content-Type': 'application/octet-stream' }), body: file, timeoutMs: 300000,
    }),
    onSuccess: result => {
      setPreview(result)
      setNamespace(String(result.namespaceId))
      setSelected([])
      setResults([])
      apply.reset()
    },
  })
  const apply = useMutation({
    mutationFn: () => fetchJson<ImportResults>(`${base}/imports/${preview?.id}/apply`, {
      method: 'POST', headers: getCsrfHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ selections: pending } satisfies components['schemas']['ImportSelectionRequest']), timeoutMs: 300000,
    }),
    onSuccess: result => {
      setResults(previous => [...previous.filter(row => imported.has(row.candidateId)), ...result.results])
      return queries.invalidateQueries({ queryKey: ['plugin-management'] })
    },
  })
  const busy = upload.isPending || apply.isPending
  const content = <div className="space-y-4">
  <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event: FormEvent) => { event.preventDefault(); if (!busy) upload.mutate() }}>
   <label className="space-y-1 text-sm">{t('pluginImport.namespace')}<select required disabled={busy} className={selectClass} value={namespace} onChange={e=>{setNamespace(e.target.value);setPreview(undefined)}}><option value="">{t('pluginManagement.selectNamespace')}</option>{namespaces.filter(n=>n.status==='ACTIVE').map(n=><option key={n.id} value={n.id}>{n.displayName}</option>)}</select></label>
   <label className="space-y-1 text-sm">{t('pluginImport.archive')}<Input required disabled={busy} type="file" accept=".zip,.tgz,.tar.gz" onChange={e=>{setFile(e.target.files?.[0]??null);setPreview(undefined)}} /></label>
   <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={repository} disabled={busy} onChange={e => { setRepository(e.target.checked); setPreview(undefined) }} />{t('pluginImport.repository')}</label>
   {repository && <p className="text-xs text-muted-foreground">{t('pluginImport.repositoryPermission')}</p>}
   <Button type="submit" disabled={!namespace || !file || busy}>{t('pluginImport.preview')}</Button>
  </form>
  <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{t('common.help')}</summary>
   <p className="mt-2 max-w-prose text-muted-foreground">{t('pluginImport.help')}</p>
   {limits.data&&<p className="mt-2 text-xs text-muted-foreground">{t('pluginImport.budgets',{package:limits.data.packageBytes,repository:limits.data.repositoryBytes,expanded:limits.data.expandedBytes,files:limits.data.files,candidates:limits.data.candidates})}</p>}
  </details>
  {upload.isPending&&<p role="status">{t('common.loading')}</p>}{upload.error&&<p role="alert" className="text-sm text-destructive">{upload.error.message}</p>}
  {preview&&<div className="space-y-4 border-t pt-4"><p className="text-sm text-muted-foreground">{t('pluginImport.expires',{ at: formatLocalDateTime(preview.expiresAt, i18n.language) })}</p>
    <PluginCandidateGroups key={preview.id} preview={preview} selections={selected} onChange={setSelected}
      projectId={namespaceId === preview.namespaceId ? projectId : undefined} imported={imported} locked={busy} offline />
    <Button disabled={!pending.length || busy || pending.some(s => !s.projectId && !s.slug?.trim())}
      onClick={() => apply.mutate()}>{t('pluginImport.apply')}</Button>
    {apply.error && <p role="alert" className="text-destructive">{apply.error.message}</p>}
    {results.length > 0 && <ul aria-live="polite" className="space-y-2 text-sm">{results.map(result => {
      const candidate = preview.candidates.find(c => c.id === result.candidateId)
      return <li key={result.candidateId} className="break-words">
        {candidate?.nativeName ?? candidate?.directory} · {candidate?.runtime} · {t(`pluginImport.status.${result.status}`)}
        {result.error && <span className="text-destructive"> · {t(`pluginImport.validation.${result.error}`, { defaultValue: result.error })}</span>}
      </li>
    })}</ul>}
  </div>}
  {reviewer&&limits.data&&<ImportBudgetEditor limits={limits.data} />}
  </div>
  return embedded ? content : <details className="space-y-4 rounded-lg border p-4">
    <summary className="cursor-pointer font-semibold">{t('pluginImport.title')}</summary>
    {content}
  </details>
}

function ImportBudgetEditor({limits}:{limits:ImportLimits}) {
 const {t}=useTranslation();const queries=useQueryClient();const [values,setValues]=useState(limits)
 const save=useMutation({mutationFn:()=>fetchJson<ImportLimits>(`${base}/import-settings`,{method:'PUT',headers:getCsrfHeaders({'Content-Type':'application/json'}),body:JSON.stringify(values)}),onSuccess:()=>queries.invalidateQueries({queryKey:['plugin-import','limits']})})
 return <details className="border-t pt-4"><summary className="cursor-pointer text-sm font-medium">{t('pluginImport.configure')}</summary><form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();save.mutate()}}>
  {(Object.keys(values) as Array<keyof ImportLimits>).map(key=><label key={key} className="space-y-1 text-sm">{t(`pluginImport.limit.${key}`)}<Input type="number" required min="1" step="1" value={values[key]} onChange={e=>setValues(current=>({...current,[key]:Number(e.target.value)}))} /></label>)}
  <div><Button type="submit" variant="outline" disabled={save.isPending}>{t('pluginImport.save')}</Button></div>{save.error&&<p role="alert" className="text-destructive">{save.error.message}</p>}{save.isSuccess&&<p role="status">{t('pluginImport.saved')}</p>}
 </form></details>
}
