import { useNodeCapabilities } from '@/features/software/use-node-capabilities'
import { SoftwareSettingsImpact, policyImpactFromResponse } from '@/features/software/settings-impact'
import { SoftwareNodeHealth } from '@/features/software/node-health'
import { SoftwareInspectorHealth } from '@/features/software/management-controls'
import { Fragment, useState } from 'react'
import { useAuth } from '@/features/auth/use-auth'
import { ApiError } from '@/shared/lib/api-error'
import { useTranslation } from 'react-i18next'
import { formatLocalDateTime } from '@/shared/lib/date-time'
import { toast } from '@/shared/lib/toast'
import { Card } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { Button } from '@/shared/ui/button'
import { Label } from '@/shared/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/shared/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/dialog'
import {
  useRollbackSoftwareSettings,
  useSoftwareSettings,
  useSoftwareSettingsHistory,
  useUpdateSoftwareSettings,
  useValidateSoftwareSettings,
} from '@/features/software/use-software-queries'
import type { SoftwarePolicyConfigDto } from '@/api/types'

type PolicyDraft = { [K in keyof SoftwarePolicyConfigDto]: number | string }

type PolicyField = {
  key: keyof SoftwarePolicyConfigDto
  unitKey: string
  scale?: number
}

/** Field order matches the spec's policy table; units come from i18n. */
const POLICY_FIELDS: PolicyField[] = [
  { key: 'maxPackageBytes', unitKey: 'GiB', scale: 1073741824 },
  { key: 'totalQuotaBytes', unitKey: 'GiB', scale: 1073741824 },
  { key: 'maxActiveUploadsPerAdmin', unitKey: 'count' },
  { key: 'chunkSizeBytes', unitKey: 'MiB', scale: 1048576 },
  { key: 'uploadIdleTimeoutMinutes', unitKey: 'minutes' },
  { key: 'failedTempRetentionHours', unitKey: 'hours' },
  { key: 'cleanupScanIntervalMinutes', unitKey: 'minutes' },
  { key: 'maxConcurrentInspectionsPerWorker', unitKey: 'count' },
  { key: 'inspectionTotalTimeoutSeconds', unitKey: 'seconds' },
  { key: 'inspectionSubprocessTimeoutSeconds', unitKey: 'seconds' },
  { key: 'inspectionSoftMemoryLimitBytes', unitKey: 'MiB', scale: 1048576 },
  { key: 'inspectionMaxExtractedBytes', unitKey: 'GiB', scale: 1073741824 },
  { key: 'inspectionMaxExtractedEntries', unitKey: 'count' },
  { key: 'maxAutoInspectionAttempts', unitKey: 'count' },
  { key: 'downloadSessionIdleTimeoutMinutes', unitKey: 'minutes' },
]

const DEFAULTS: SoftwarePolicyConfigDto = {
  maxPackageBytes: 5368709120, totalQuotaBytes: 536870912000, maxActiveUploadsPerAdmin: 2,
  chunkSizeBytes: 8388608, uploadIdleTimeoutMinutes: 1440, failedTempRetentionHours: 168,
  cleanupScanIntervalMinutes: 5, maxConcurrentInspectionsPerWorker: 1,
  inspectionTotalTimeoutSeconds: 900, inspectionSubprocessTimeoutSeconds: 60,
  inspectionSoftMemoryLimitBytes: 536870912, inspectionMaxExtractedBytes: 21474836480,
  inspectionMaxExtractedEntries: 10000, maxAutoInspectionAttempts: 3,
  downloadSessionIdleTimeoutMinutes: 1440,
}

/**
 * Dynamic policy settings. Saves are guarded by the expected revision
 * (optimistic locking) and a mandatory change reason; validation and the
 * revision history with rollback sit alongside the form.
 */
export function SoftwareSettingsPage() {
  const { t, i18n } = useTranslation()
  const { hasRole } = useAuth()
  const canEdit = hasRole('SUPER_ADMIN')
  const settings = useSoftwareSettings()
  const nodeCapabilities = useNodeCapabilities()
  const history = useSoftwareSettingsHistory(canEdit)
  const validate = useValidateSoftwareSettings()
  const update = useUpdateSoftwareSettings()
  const rollback = useRollbackSoftwareSettings()

  const [draft, setDraft] = useState<PolicyDraft | null>(null)
  const [draftRevision, setDraftRevision] = useState<number | null>(null)
  const [changeReason, setChangeReason] = useState('')
  const [impact, setImpact] = useState<unknown>(null)
  const [violations, setViolations] = useState<{ field: string; messageCode: string; details?: string }[]>([])
  const [rollbackTarget, setRollbackTarget] = useState<number | null>(null)
  const [rollbackReason, setRollbackReason] = useState('')

  // Render-phase initialization so the form is also correct in static renders;
  // a rollback resets the draft by setting it back to null.
  if (settings.data && draft == null) {
    setDraft(settings.data.config)
    setDraftRevision(settings.data.revision)
  }

  const setField = (key: keyof SoftwarePolicyConfigDto, value: string) => {
    setImpact(null)
    setDraft((current) =>
      current ? { ...current, [key]: value === '' ? '' : Number(value) * (POLICY_FIELDS.find(field => field.key === key)?.scale ?? 1) } : current,
    )
  }

  const validNumbers = draft != null && POLICY_FIELDS.every(({ key }) => String(draft[key]).trim() !== '' && Number.isSafeInteger(Number(draft[key])) && Number(draft[key]) > 0)
  const configValue = () => Object.fromEntries(POLICY_FIELDS.map(({ key }) => [key, Number(draft?.[key])])) as SoftwarePolicyConfigDto

  const handleValidate = () => {
    if (!canEdit || !validNumbers) return
    validate.mutate(configValue(), {
      onSuccess: (result) => {
        setViolations(result.violations.flatMap(v => v.field && v.messageCode ? [{ field: v.field, messageCode: v.messageCode, details: (v.messageArgs ?? []).map(String).join(' · ') }] : []))
        setImpact(policyImpactFromResponse(result))
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
    })
  }

  const handleSave = () => {
    if (!canEdit || !settings.data || !validNumbers || changeReason.trim() === '') return
    update.mutate(
      { expectedRevision: draftRevision ?? settings.data.revision, changeReason: changeReason.trim(), config: configValue() },
      {
        onSuccess: (saved) => {
          setImpact(null)
          setDraft(saved.config)
          setDraftRevision(saved.revision)
          toast.success(t('softwareSettings.saveSuccess'))
          setChangeReason('')
          setViolations([])
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : String(error)),
      },
    )
  }

  const handleRollback = () => {
    if (!canEdit || rollbackTarget == null || draftRevision == null || rollbackReason.trim() === '') return
    rollback.mutate(
      { fromRevision: rollbackTarget, expectedRevision: draftRevision, changeReason: rollbackReason.trim() },
      {
        onSuccess: () => {
          toast.success(t('softwareSettings.rollbackSuccess'))
          setRollbackTarget(null)
          setRollbackReason('')
          setDraft(null)
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : String(error)),
      },
    )
  }

  if (settings.isError) return <p role="alert" className="p-8 text-destructive">{settings.error instanceof Error ? settings.error.message : t('apiError.serverError')}</p>

  if (settings.isLoading || !settings.data || !draft) {
    return <p className="p-8 text-muted-foreground">{t('common.loading')}</p>
  }

  const fieldRange = (key: keyof SoftwarePolicyConfigDto): [number, number | undefined] => {
    const limits = settings.data.deploymentLimits
    const positive = (value: unknown) => typeof value === 'number' && value > 0 ? value : undefined
    const minimum = (...values: (number | undefined)[]) => {
      const known = values.filter((value): value is number => value != null)
      return known.length > 0 ? Math.min(...known) : undefined
    }
    const maxima: Partial<Record<keyof SoftwarePolicyConfigDto, number | undefined>> = {
      maxActiveUploadsPerAdmin: 100, maxConcurrentInspectionsPerWorker: 16,
      inspectionMaxExtractedEntries: 1000000, maxAutoInspectionAttempts: 10,
      uploadIdleTimeoutMinutes: 2147483647, downloadSessionIdleTimeoutMinutes: 2147483647,
      failedTempRetentionHours: 2147483647, cleanupScanIntervalMinutes: 2147483647,
      inspectionTotalTimeoutSeconds: 2147483647,
      maxPackageBytes: minimum(positive(draft.totalQuotaBytes), positive(draft.chunkSizeBytes) == null ? undefined : Number(draft.chunkSizeBytes) * 10000),
      chunkSizeBytes: minimum(positive(limits.proxyMaxBodyBytes), positive(draft.maxPackageBytes), nodeCapabilities.commonRequestBodyLimitBytes ?? settings.data.config.chunkSizeBytes),
      inspectionSoftMemoryLimitBytes: positive(limits.workerAvailableMemoryBytes),
      inspectionSubprocessTimeoutSeconds: minimum(2147483647, positive(draft.inspectionTotalTimeoutSeconds)),
    }
    const min = key === 'chunkSizeBytes' ? 5242880 : key === 'maxPackageBytes' ? positive(draft.chunkSizeBytes) ?? 1 : key === 'totalQuotaBytes' ? positive(draft.maxPackageBytes) ?? 1 : 1
    return [min, maxima[key]]
  }
  const rangeText = (field: PolicyField) => {
    const [min, max] = fieldRange(field.key)
    const format = (value: number) => field.scale ? value < 1048576 ? `${value.toLocaleString(i18n.language)} B` : value < 1073741824 ? `${(value / 1048576).toLocaleString(i18n.language)} MiB` : `${(value / 1073741824).toLocaleString(i18n.language)} GiB` : `${value.toLocaleString(i18n.language)} ${t(`softwareSettings.units.${field.unitKey}`)}`
    return max == null ? t('softwareSettings.minimumRange', { min: format(min) }) : t('softwareSettings.allowedRange', { min: format(min), max: format(max) })
  }
  const groups: Partial<Record<keyof SoftwarePolicyConfigDto, string>> = {
    maxPackageBytes: 'softwareSettings.groupUpload',
    failedTempRetentionHours: 'softwareSettings.groupCleanup',
    maxConcurrentInspectionsPerWorker: 'softwareSettings.groupInspection',
    downloadSessionIdleTimeoutMinutes: 'softwareSettings.groupDownload',
  }

  const conflict = (update.error instanceof ApiError && update.error.status === 409) || (rollback.error instanceof ApiError && rollback.error.status === 409)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t('softwareSettings.title')}</h1>
        <p className="text-sm text-muted-foreground">
          {t('softwareSettings.revision')} #{settings.data.revision} ·{' '}
          {t('softwareSettings.changedBy')} {settings.data.changedBy} ·{' '}
          {formatLocalDateTime(settings.data.changedAt, i18n.language)}
        </p>
      </div>

      {!canEdit ? <p className="text-sm text-muted-foreground">{t('softwareSettings.readOnly')}</p> : null}
      {canEdit && draftRevision !== settings.data.revision ? <Button variant="outline" onClick={() => {
        setDraft(settings.data!.config); setDraftRevision(settings.data!.revision); setViolations([]); setImpact(null)
      }}>{t('softwareSettings.refreshDraft')}</Button> : null}
      {conflict ? (
        <Card className="border-destructive p-3 text-sm text-destructive">
          {t('softwareSettings.revisionConflict')}
        </Card>
      ) : null}

      <SoftwareSettingsImpact value={impact ?? policyImpactFromResponse(settings.data)} preview={impact != null} />
      <SoftwareNodeHealth />
      <SoftwareInspectorHealth />
      <Card className="space-y-4 p-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {POLICY_FIELDS.map((field) => (
            <Fragment key={field.key}>
            {groups[field.key] ? <h2 className="col-span-full mt-2 font-semibold">{t(groups[field.key]!)}</h2> : null}
            <div className="space-y-1">
              <Label htmlFor={`software-policy-${field.key}`}>
                {t(`softwareSettings.fields.${field.key}`)}
              </Label>
              <Input
                id={`software-policy-${field.key}`}
                type="number"
                min={fieldRange(field.key)[0] / (field.scale ?? 1)}
                max={fieldRange(field.key)[1] == null ? undefined : fieldRange(field.key)[1]! / (field.scale ?? 1)}
                step={field.scale ? "any" : 1}
                readOnly={!canEdit}
                value={draft[field.key] === '' ? '' : Number(draft[field.key]) / (field.scale ?? 1)}
                onChange={(event) => setField(field.key, event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {field.scale ? field.unitKey : t(`softwareSettings.units.${field.unitKey}`)} · {t('softwareSettings.defaultValue', { value: DEFAULTS[field.key] / (field.scale ?? 1) })}
              </p>
              <p className="text-xs text-muted-foreground">{rangeText(field)} {t('softwareSettings.serverValidated')}</p>
              <p className="text-xs text-muted-foreground">{t(field.key === 'totalQuotaBytes' ? 'softwareSettings.immediateQuota' : field.key === 'cleanupScanIntervalMinutes' ? 'softwareSettings.nextCleanup' : 'softwareSettings.newTasks')}</p>
              {violations
                .filter((violation) => violation.field === field.key)
                .map((violation) => (
                  <p key={violation.messageCode} className="text-xs text-destructive">
                    {t(violation.messageCode)} {violation.details}
                  </p>
                ))}
            </div>
            </Fragment>
          ))}
        </div>

        {canEdit ? <div className="space-y-2">
          <Label htmlFor="software-policy-reason">{t('softwareSettings.changeReason')}</Label>
          <Input
            id="software-policy-reason"
            value={changeReason}
            onChange={(event) => setChangeReason(event.target.value)}
            placeholder={t('softwareSettings.changeReasonPlaceholder')}
          />
        </div> : null}

        {canEdit ? <div className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={handleValidate} disabled={validate.isPending || !validNumbers}>
            {t('softwareSettings.validate')}
          </Button>
          <Button onClick={handleSave} disabled={update.isPending || !validNumbers || changeReason.trim() === ''}>
            {t('softwareSettings.save')}
          </Button>
        </div> : null}
      </Card>

      {canEdit ? <Card>
        <h2 className="p-4 pb-2 text-lg font-semibold">{t('softwareSettings.history')}</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('softwareSettings.revision')}</TableHead>
              <TableHead>{t('softwareSettings.changedBy')}</TableHead>
              <TableHead>{t('softwareSettings.changeReason')}</TableHead>
              <TableHead>{t('softwareSettings.changedAt')}</TableHead>
              <TableHead className="text-right">{t('softwareSettings.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(history.data ?? []).map((revision) => (
              <TableRow key={revision.revision}>
                <TableCell className="font-mono text-sm">#{revision.revision}</TableCell>
                <TableCell className="text-sm">{revision.changedBy}</TableCell>
                <TableCell className="max-w-64 truncate text-sm" title={revision.changeReason}>
                  {revision.changeReason}
                </TableCell>
                <TableCell className="text-sm">
                  {formatLocalDateTime(revision.createdAt, i18n.language)}
                </TableCell>
                <TableCell className="text-right">
                  {revision.revision !== settings.data.revision ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setRollbackTarget(revision.revision)}
                    >
                      {t('softwareSettings.rollback')}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t('softwareSettings.currentRevision')}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card> : null}

      <Dialog open={rollbackTarget != null} onOpenChange={(open) => { if (!open) setRollbackTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('softwareSettings.rollbackTitle', { revision: rollbackTarget ?? 0 })}
            </DialogTitle>
            <DialogDescription>{t('softwareSettings.rollbackDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="software-rollback-reason">{t('softwareSettings.changeReason')}</Label>
            <Input
              id="software-rollback-reason"
              value={rollbackReason}
              onChange={(event) => setRollbackReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRollbackTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={handleRollback}
              disabled={rollback.isPending || rollbackReason.trim() === ''}
            >
              {t('softwareSettings.rollback')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default SoftwareSettingsPage
