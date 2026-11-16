import { useTranslation } from 'react-i18next'

const record = (value: unknown): Record<string, unknown> => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Server-computed snapshot: lowering quota preserves existing objects and admitted uploads. */
export function SoftwareSettingsImpact({ value, preview = true }: { value: unknown; preview?: boolean }) {
  const { t } = useTranslation()
  if (value == null) return null
  const impact = record(value)
  if (impact.usageKnown !== true) return <p role="status">{t('softwareSettings.usageUnknown')}</p>
  const gib = (key: string) => typeof impact[key] === 'number' ? (impact[key] as number) / 1073741824 : 0
  return <section className="rounded-lg border p-3 text-sm" role="status">
    <h3 className="font-semibold">{t(preview ? 'softwareSettings.impactTitle' : 'softwareSettings.currentUsage')}</h3>
    <p>{t('softwareSettings.usageImpact', { used: gib('usedBytes'), reserved: gib('reservedBytes'), available: gib('availableBytes') })}</p>
    {gib('quotaExceededBytes') > 0 ? <p className="text-amber-700 dark:text-amber-400">{t('softwareSettings.quotaExceeded', { excess: gib('quotaExceededBytes') })}</p> : null}
    <p className="text-muted-foreground">{t('softwareSettings.impactSnapshots')}</p>
  </section>
}

export function policyImpactFromResponse(value: unknown): unknown { return record(value).impact }
