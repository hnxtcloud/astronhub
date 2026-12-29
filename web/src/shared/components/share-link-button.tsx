import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link2 } from 'lucide-react'
import { copyToClipboard } from '@/shared/lib/clipboard'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'

export function ShareLinkButton() {
  const { t } = useTranslation()
  const [manualLink, setManualLink] = useState('')

  async function copyLink() {
    // The browser path includes the deployment prefix, without returnTo or local view state.
    const link = window.location.origin + window.location.pathname
    try {
      await copyToClipboard(link)
      toast.success(t('market.linkCopied'))
    } catch {
      setManualLink(link)
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 px-3" onClick={copyLink}>
        <Link2 size={16} aria-hidden />
        {t('market.copyLink')}
      </Button>
      <Dialog open={!!manualLink} onOpenChange={open => { if (!open) setManualLink('') }}>
        <DialogContent>
          <DialogTitle>{t('market.copyLink')}</DialogTitle>
          <DialogDescription>{t('market.copyManually')}</DialogDescription>
          <Input readOnly value={manualLink} aria-label={t('market.copyLink')} onFocus={event => event.currentTarget.select()} />
        </DialogContent>
      </Dialog>
    </>
  )
}
