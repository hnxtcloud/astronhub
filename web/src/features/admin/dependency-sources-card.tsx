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

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('systemConfig.dependencySources.title')}</CardTitle>
        <p id="npm-registry-help" className="text-sm text-muted-foreground">
          {t('systemConfig.dependencySources.help')}
        </p>
      </CardHeader>
      <CardContent>
        {settings.isPending && <p className="text-sm text-muted-foreground">{t('systemConfig.loading')}</p>}
        {settings.isError && <p role="alert" className="text-sm text-destructive">{t('systemConfig.loadFailed')}</p>}
        {settings.data && (
          <form className="space-y-4" onSubmit={(event) => {
            event.preventDefault()
            if (draft && !save.isPending) save.mutate({ ...draft, npmRegistry: draft.npmRegistry.trim() })
          }}>
            <div className="space-y-2">
              <Label htmlFor="npm-registry">{t('systemConfig.dependencySources.npmRegistry')}</Label>
              <Input
                id="npm-registry"
                type="url"
                aria-describedby="npm-registry-help"
                value={draft?.npmRegistry ?? settings.data.npmRegistry}
                maxLength={2048}
                disabled={save.isPending}
                onChange={(event) => {
                  if (!settings.data) return
                  setDraft({ npmRegistry: event.target.value, version: draft?.version ?? settings.data.version })
                  save.reset()
                }}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!draft || draft.npmRegistry.trim() === settings.data.npmRegistry || save.isPending}>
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
