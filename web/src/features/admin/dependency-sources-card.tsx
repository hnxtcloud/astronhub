import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiError, systemConfigApi } from '@/api/client'
import type { components } from '@/api/generated/schema'
import { Button } from '@/shared/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'

const queryKey = ['system-config', 'dependency-sources']
const sourceFields = [
  { key: 'npmRegistry', id: 'npm-registry' },
  { key: 'mavenRepository', id: 'maven-repository' },
  { key: 'pypiIndex', id: 'pypi-index' },
  { key: 'goProxy', id: 'go-proxy' },
] as const

export function DependencySourcesCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey, queryFn: systemConfigApi.getDependencySources })
  const [draft, setDraft] = useState<components['schemas']['DependencySourcesUpdateRequest'] | null>(null)
  const save = useMutation({
    mutationFn: systemConfigApi.updateDependencySources,
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKey, updated)
      setDraft(null)
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey })
        setDraft(null)
      }
    },
  })
  const error = save.error instanceof ApiError && save.error.status === 409
    ? t('systemConfig.changedElsewhere')
    : save.error?.message
  const values = draft ?? settings.data
  const submission = draft && {
    ...draft,
    npmRegistry: draft.npmRegistry.trim(),
    mavenRepository: draft.mavenRepository?.trim() ?? '',
    pypiIndex: draft.pypiIndex?.trim() ?? '',
    goProxy: draft.goProxy?.trim() ?? '',
  }
  const canSave = submission && !save.isPending && sourceFields.some(({ key }) =>
    submission[key] !== (settings.data?.[key] ?? ''),
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('systemConfig.dependencySources.title')}</CardTitle>
        <p id="dependency-sources-help" className="text-sm text-muted-foreground">
          {t('systemConfig.dependencySources.help')}
        </p>
      </CardHeader>
      <CardContent>
        {settings.isPending && <p className="text-sm text-muted-foreground">{t('systemConfig.loading')}</p>}
        {settings.isError && <p role="alert" className="text-sm text-destructive">{t('systemConfig.loadFailed')}</p>}
        {values && (
          <form className="space-y-4" onSubmit={(event) => {
            event.preventDefault()
            if (submission && canSave) save.mutate(submission)
          }}>
            {sourceFields.map(({ key, id }) => (
              <div className="space-y-2" key={key}>
                <Label htmlFor={id}>{t(`systemConfig.dependencySources.${key}`)}</Label>
                <Input
                  id={id}
                  type="url"
                  aria-describedby="dependency-sources-help"
                  value={values[key] ?? ''}
                  maxLength={2048}
                  disabled={save.isPending}
                  onChange={(event) => {
                    setDraft({ ...values, [key]: event.target.value })
                    save.reset()
                  }}
                />
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!canSave}>
                {t('systemConfig.dependencySources.save')}
              </Button>
              {save.isSuccess && <p role="status" className="text-sm">{t('systemConfig.saved')}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  )
}
