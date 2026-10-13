import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { softwareApi } from '@/api/client'
import { useAuth } from '@/features/auth/use-auth'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'

const record = (value: unknown): Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Shows durable reports; absence and staleness never become made-up deployment defaults. */
export function SoftwareNodeHealth() {
  const { t } = useTranslation()
  const reports = useQuery({ queryKey: ['software', 'service-nodes'], queryFn: () => softwareApi.serviceNodes(), refetchInterval: 5000 })
  const nodes = Array.isArray(reports.data) ? reports.data.map(record) : []
  return <section className="rounded-lg border p-4">
    <h2 className="font-semibold">{t('softwareSettings.serviceNodes')}</h2>
    <p className="text-sm text-muted-foreground">{t('softwareSettings.nodeReportHelp')}</p>
    {reports.isLoading ? <p>{t('common.loading')}</p> : reports.isError ? <p role="alert">{reports.error.message}</p> : nodes.length === 0 ? <p>{t('softwareSettings.noNodes')}</p> : <ul>
      {nodes.map(node => <li key={String(node.nodeId)} className="space-y-1 py-2 text-sm">
        <span className="font-mono">{String(node.nodeId)}</span> · {t(node.online === true ? 'softwareSettings.online' : 'softwareSettings.offline')} · {t('softwareSettings.revision')} #{String(node.reportedPolicyRevision ?? '')}
        <p>{node.capabilityKnown === true ? t('softwareSettings.nodeCapacity', { memory: Number(node.requestBodyLimitBytes) / 1048576 }) : t('softwareSettings.unknownCapacity')}</p>
        <p className="text-muted-foreground">{t('softwareSettings.lastSeen')}: {String(node.lastSeenAt ?? '')}</p>
        {node.online !== true ? <RetireNode nodeId={String(node.nodeId)} /> : null}
      </li>)}
    </ul>}
  </section>
}

function RetireNode({ nodeId }: { nodeId: string }) {
  const { hasRole } = useAuth()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [reason, setReason] = useState('')
  const retire = useMutation({ mutationFn: () => softwareApi.retireServiceNode(nodeId, reason.trim()), onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['software', 'service-nodes'] })
  } })
  if (!hasRole('SUPER_ADMIN')) return null
  return <div className="flex flex-wrap items-end gap-2">
    <div><Label htmlFor={`retire-node-${nodeId}`}>{t('softwareSettings.retireReason')}</Label>
      <Input id={`retire-node-${nodeId}`} value={reason} onChange={event => setReason(event.target.value)} /></div>
    <Button size="sm" variant="outline" disabled={!reason.trim() || retire.isPending} onClick={() => retire.mutate()}>{t('softwareSettings.retireNode')}</Button>
    {retire.error ? <p role="alert" className="text-destructive">{retire.error.message}</p> : null}
  </div>
}
