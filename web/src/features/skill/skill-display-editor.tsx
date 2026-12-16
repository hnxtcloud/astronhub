import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SkillDetail } from '@/api/types'
import { useUpdateSkillDisplay } from '@/shared/hooks/use-skill-queries'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'

export function SkillDisplayEditor({ skill }: { skill: Pick<SkillDetail, 'id' | 'displayName' | 'summary'> }) {
  const { t } = useTranslation()
  const update = useUpdateSkillDisplay(skill.id)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [summary, setSummary] = useState('')
  const unchanged = name.trim() === skill.displayName && summary.trim() === (skill.summary ?? '')

  return <Dialog open={open} onOpenChange={next => {
    if (update.isPending) return
    if (next) {
      update.reset()
      setName(skill.displayName)
      setSummary(skill.summary ?? '')
    }
    setOpen(next)
  }}>
    <DialogTrigger asChild>
      <Button variant="outline"><Pencil className="h-4 w-4" aria-hidden />{t('skillDetail.editDisplay')}</Button>
    </DialogTrigger>
    <DialogContent hideClose={update.isPending}>
      <DialogHeader>
        <DialogTitle>{t('skillDetail.editDisplay')}</DialogTitle>
        <DialogDescription>{t('skillDetail.displayHint')}</DialogDescription>
      </DialogHeader>
      <form className="space-y-5" onSubmit={event => {
        event.preventDefault()
        if (!name.trim() || unchanged || update.isPending) return
        update.mutate({ displayName: name.trim(), summary: summary.trim() }, {
          onSuccess: () => {
            setOpen(false)
            toast.success(t('skillDetail.displaySaved'))
          },
        })
      }}>
        <label className="block space-y-2 text-sm font-medium">
          <span>{t('skillDetail.displayName')}</span>
          <Input required maxLength={200} disabled={update.isPending} value={name} onChange={event => setName(event.target.value)} />
        </label>
        <label className="block space-y-2 text-sm font-medium">
          <span>{t('skillDetail.displaySummary')}</span>
          <Textarea rows={5} maxLength={20000} disabled={update.isPending} value={summary} onChange={event => setSummary(event.target.value)} />
        </label>
        {update.error && <p role="alert" className="text-sm text-destructive">{update.error.message}</p>}
        <DialogFooter className="sm:justify-end">
          <Button type="button" variant="outline" disabled={update.isPending} onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={!name.trim() || unchanged || update.isPending}>{t('common.save')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
