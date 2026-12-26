import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { softwareApi } from '@/api/client'
import { useAuth } from '@/features/auth/use-auth'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'


export function SoftwareDeletionControl({ packageId, status }: { packageId: number; status: string }) {
  const { hasRole } = useAuth()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [reason, setReason] = useState('')
  const [requested, setRequested] = useState(false)
  const deletion = useQuery({ queryKey: ['software', 'deletion', packageId], queryFn: () => softwareApi.packageDeletionStatus(packageId),
    enabled: hasRole('SUPER_ADMIN') && (requested || status === 'DELETING' || status === 'DELETED'),
    refetchInterval: query => query.state.data?.status === 'COMPLETED' ? false : 2000 })
  const remove = useMutation({ mutationFn: () => softwareApi.deletePackage(packageId, reason.trim()), onSuccess: () => {
    setRequested(true); setEditing(false)
    queryClient.invalidateQueries({ queryKey: ['software', 'admin'] })
  } })
  if (!hasRole('SUPER_ADMIN')) return null
  if (requested || status === 'DELETING' || status === 'DELETED') {
    const result = deletion.data
    return <div className="text-sm" role="status">{t(result?.status === 'COMPLETED' ? 'softwareAdmin.deleteComplete' : 'softwareAdmin.deletePending')}
      {typeof result?.lastError === 'string' ? <p className="text-destructive">{result?.lastError}</p> : null}
      {deletion.isError ? <p className="text-destructive">{t('apiError.serverError')}</p> : null}
    </div>
  }
  if (!['DRAFT', 'PUBLISHED', 'TAKEN_DOWN'].includes(status)) return null
  return editing ? <div className="space-y-2 text-left">
    <Label htmlFor={`delete-reason-${packageId}`}>{t('softwareAdmin.deleteReason')}</Label>
    <Input id={`delete-reason-${packageId}`} value={reason} onChange={event => setReason(event.target.value)} />
    {remove.error ? <p role="alert" className="text-sm text-destructive">{remove.error.message}</p> : null}
    <Button variant="destructive" size="sm" disabled={!reason.trim() || remove.isPending} onClick={() => remove.mutate()}>{t('softwareAdmin.deletePackage')}</Button>
    <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
  </div> : <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>{t('softwareAdmin.deletePackage')}</Button>
}

export function SoftwareInspectorHealth() {
  const { t } = useTranslation()
  const health = useQuery({ queryKey: ['software', 'inspector-health'], queryFn: () => softwareApi.inspectorHealth(), refetchInterval: 15000 })
  const data = health.data
  const workers = data?.workers ?? []
  return <section className="space-y-2 rounded-lg border p-4">
    <h2 className="text-lg font-semibold">{t('softwareSettings.workerHealth')}</h2>
    {health.isError ? <p role="alert" className="text-destructive">{t('apiError.serverError')}</p> : health.isLoading ? <p>{t('common.loading')}</p> : <>
      <p className="text-sm">{t('softwareSettings.pendingTasks', { count: Number(data?.pendingTasks ?? 0) })} · {t('softwareSettings.revision')} #{String(data?.activePolicyRevision ?? '')}</p>
      {!workers.some(worker => worker.online === true) ? <p role="alert" className="text-destructive">{t('softwareSettings.workerOffline')}</p> : null}
      <ul className="divide-y">{workers.map(worker => <li key={String(worker.workerId)} className="space-y-1 py-2 text-sm">
        <span className="font-mono">{String(worker.workerId)}</span> · {t(worker.online === true ? 'softwareSettings.online' : 'softwareSettings.offline')} · {t('softwareSettings.revision')} #{String(worker.reportedPolicyRevision ?? '')}
        <p className="text-muted-foreground">{t('softwareSettings.workerCapacity', { count: Number(worker.maxConcurrentInspections ?? 0), memory: Number(worker.memoryLimitBytes ?? 0) / 1048576 })}</p>
        <p className="text-muted-foreground">{t('softwareSettings.workerCacheCapacity', { cache: Number(worker.cacheLimitBytes ?? 0) / 1073741824, ceiling: Math.max(0, Math.floor(Number(worker.cacheLimitBytes ?? 0) / Math.max(1, Number(worker.maxConcurrentInspections ?? 1))) - 67108864) / 1073741824 })}</p>
        <p className="text-muted-foreground">{t('softwareSettings.lastSeen')}: {String(worker.lastSeenAt ?? '')}</p>
        {worker.online !== true ? <RetireWorker workerId={String(worker.workerId)} /> : null}
      </li>)}</ul>
    </>}
  </section>
}

function RetireWorker({ workerId }: { workerId: string }) {
  const { hasRole } = useAuth()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [reason, setReason] = useState('')
  const retire = useMutation({ mutationFn: () => softwareApi.retireInspector(workerId, reason.trim()), onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['software', 'inspector-health'] })
    queryClient.invalidateQueries({ queryKey: ['software', 'settings'] })
  } })
  if (!hasRole('SUPER_ADMIN')) return null
  return <div className="flex flex-wrap items-end gap-2">
    <div><Label htmlFor={`retire-${workerId}`}>{t('softwareSettings.retireReason')}</Label>
      <Input id={`retire-${workerId}`} value={reason} onChange={event => setReason(event.target.value)} /></div>
    <Button size="sm" variant="outline" disabled={!reason.trim() || retire.isPending} onClick={() => retire.mutate()}>{t('softwareSettings.retireWorker')}</Button>
    {retire.error ? <p role="alert" className="text-destructive">{retire.error.message}</p> : null}
  </div>
}
