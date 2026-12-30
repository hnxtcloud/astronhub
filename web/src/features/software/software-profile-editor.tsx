import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SoftwareAppSummary } from '@/api/types'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { Textarea } from '@/shared/ui/textarea'
import { useUpdateSoftwareApp } from './use-software-queries'

type SoftwareProfile = Pick<SoftwareAppSummary, 'id' | 'name' | 'slug' | 'description' | 'iconObjectKey' | 'categoryCode'>

export function SoftwareProfileEditor({ app }: { app: SoftwareProfile }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('softwareAdmin.editProfile')}</Button>
      {open && <SoftwareProfileDialog app={app} onClose={() => setOpen(false)} />}
    </>
  )
}

function SoftwareProfileDialog({ app, onClose }: { app: SoftwareProfile; onClose: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(app.name)
  const [description, setDescription] = useState(app.description ?? '')
  const save = useUpdateSoftwareApp()

  const submit = () => {
    if (!name.trim() || save.isPending) return
    save.mutate({
      appId: app.id,
      request: {
        name: name.trim(),
        description: description === (app.description ?? '') ? app.description ?? undefined : description.trim() || undefined,
        iconObjectKey: app.iconObjectKey ?? undefined,
        categoryCode: app.categoryCode ?? undefined,
      },
    }, { onSuccess: onClose })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('softwareAdmin.editProfile')}</DialogTitle>
          <DialogDescription>{t('softwareAdmin.editProfileHint', { slug: app.slug })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="software-app-name-edit">{t('softwareAdmin.name')}</Label>
          <Input id="software-app-name-edit" value={name} required maxLength={200} disabled={save.isPending}
            onChange={event => setName(event.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="software-app-description-edit">{t('softwareAdmin.description')}</Label>
          <Textarea id="software-app-description-edit" value={description} maxLength={20000} rows={8}
            disabled={save.isPending} onChange={event => setDescription(event.target.value)} />
        </div>
        {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={submit} disabled={!name.trim() || save.isPending}>{t('common.save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
