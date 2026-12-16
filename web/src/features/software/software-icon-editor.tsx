import { useEffect, useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SoftwareAppAdminSummary } from '@/api/types'
import { ApplicationIcon } from '@/shared/components/application-icon'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { toast } from '@/shared/lib/toast'
import { useSetSoftwareIcon } from './use-software-queries'

interface Props {
  app: Pick<SoftwareAppAdminSummary, 'id' | 'name' | 'slug' | 'iconVersion'>
  onSaved?: (app: SoftwareAppAdminSummary) => void
}

export function SoftwareIconEditor({ app, onSaved }: Props) {
  const { t } = useTranslation()
  const save = useSetSoftwareIcon(app.id)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<{ file: File; url: string }>()
  const [reset, setReset] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url)
  }, [preview])

  function choose(file: File) {
    const valid = ['image/png', 'image/jpeg'].includes(file.type) && file.size > 0 && file.size <= 2 * 1024 * 1024
    setInvalid(!valid)
    setReady(false)
    setReset(false)
    setPreview(valid ? { file, url: URL.createObjectURL(file) } : undefined)
    save.reset()
  }

  function submit() {
    if (save.isPending || (!reset && (!ready || invalid || !preview))) return
    save.mutate(preview?.file ?? null, {
      onSuccess: updated => {
        onSaved?.(updated)
        setOpen(false)
        setPreview(undefined)
        toast.success(t('softwareAdmin.iconSaved'))
      },
    })
  }

  return <Dialog open={open} onOpenChange={next => {
    if (save.isPending) return
    setOpen(next)
    setPreview(undefined)
    setInvalid(false)
    setReset(false)
    setReady(false)
    save.reset()
  }}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline"><ImagePlus size={16} aria-hidden />{t('softwareAdmin.replaceIcon')}</Button>
    </DialogTrigger>
    <DialogContent hideClose={save.isPending}>
      <DialogHeader>
        <DialogTitle>{t('softwareAdmin.replaceIcon')}</DialogTitle>
        <DialogDescription>{t('softwareAdmin.iconHint')}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-4">
        {preview && !invalid ? (
          <img key={preview.url} className="h-24 w-24 rounded-2xl object-contain" src={preview.url} alt={t('softwareAdmin.iconPreview')}
            onError={() => setInvalid(true)} onLoad={({ currentTarget }) => {
              if (Math.max(currentTarget.naturalWidth, currentTarget.naturalHeight) > 2048) setInvalid(true)
              else setReady(true)
            }} />
        ) : (
          <ApplicationIcon type="SOFTWARE" size="detail" slug={app.slug} appId={app.id} iconVersion={reset ? null : app.iconVersion} />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <p className="break-words text-sm font-medium">{app.name}</p>
          <input ref={input} type="file" accept="image/png,image/jpeg" hidden aria-label={t('softwareAdmin.chooseIcon')}
            disabled={save.isPending} onChange={event => {
              const file = event.currentTarget.files?.[0]
              if (file) choose(file)
              event.currentTarget.value = ''
            }} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => input.current?.click()}>
              {t('softwareAdmin.chooseIcon')}
            </Button>
            {app.iconVersion && <Button type="button" variant="ghost" disabled={save.isPending || reset}
              onClick={() => { setPreview(undefined); setInvalid(false); setReset(true); save.reset() }}>
              {t('softwareAdmin.defaultIcon')}
            </Button>}
          </div>
        </div>
      </div>
      {(invalid || save.error) && <p role="alert" className="text-sm text-destructive">
        {invalid ? t('softwareAdmin.invalidIcon') : save.error?.message}
      </p>}
      <DialogFooter className="sm:justify-end">
        <Button type="button" variant="outline" disabled={save.isPending} onClick={() => { setOpen(false); setPreview(undefined) }}>
          {t('common.cancel')}
        </Button>
        <Button type="button" disabled={save.isPending || (!reset && (!ready || invalid))} onClick={submit}>
          {save.isPending ? t('common.loading') : t('common.save')}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
