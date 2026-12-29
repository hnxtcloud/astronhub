import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Upload } from 'lucide-react'
import type { SoftwareRelease } from '@/api/types'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Label } from '@/shared/ui/label'
import { Textarea } from '@/shared/ui/textarea'
import { ReleaseNotes } from './release-notes'

const MAX_NOTES_LENGTH = 20_000

interface ReleaseNotesDialogProps {
  release?: SoftwareRelease
  pending: boolean
  onClose: () => void
  onSave: (displayVersion: string, releaseNotes: string) => void
}

export function ReleaseNotesDialog({ release, pending, onClose, onSave }: ReleaseNotesDialogProps) {
  const { t } = useTranslation()
  const [version, setVersion] = useState(release?.displayVersion ?? '')
  const [notes, setNotes] = useState(release?.releaseNotes ?? '')
  const [preview, setPreview] = useState(false)
  const [reading, setReading] = useState(false)
  const [replacement, setReplacement] = useState<string>()
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const notesId = release ? 'software-release-notes-edit' : 'software-release-notes'
  const busy = pending || reading || replacement !== undefined
  const tooLong = t('softwareAdmin.notesTooLong', { max: MAX_NOTES_LENGTH })

  async function importNotes(file: File) {
    setError('')
    if (!/\.(md|markdown)$/i.test(file.name)) {
      setError(t('softwareAdmin.invalidNotesType'))
      return
    }
    // Bound memory before decoding, allowing for multibyte UTF-8 and CRLF.
    if (file.size > MAX_NOTES_LENGTH * 4) {
      setError(tooLong)
      return
    }
    setReading(true)
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n')
      if (text.includes('\0')) {
        setError(t('softwareAdmin.notesReadFailed'))
      } else if (!text.trim()) {
        setError(t('softwareAdmin.emptyNotesFile'))
      } else if (text.length > MAX_NOTES_LENGTH) {
        setError(tooLong)
      } else if (notes.trim() && text !== notes) {
        setReplacement(text)
      } else {
        setNotes(text)
        setPreview(false)
      }
    } catch {
      setError(t('softwareAdmin.notesReadFailed'))
    } finally {
      setReading(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="grid-cols-1">
        <DialogHeader>
          <DialogTitle>{t(release ? 'softwareAdmin.editReleaseNotes' : 'softwareAdmin.createRelease')}</DialogTitle>
          <DialogDescription>{release
            ? t('softwareAdmin.editReleaseNotesDescription', { version })
            : t('softwareAdmin.createReleaseDescription')}</DialogDescription>
        </DialogHeader>
        {!release && <div className="space-y-2">
          <Label htmlFor="software-release-version">{t('softwareAdmin.displayVersion')}</Label>
          <Input id="software-release-version" value={version} disabled={pending}
            onChange={event => setVersion(event.target.value)} placeholder="1.0.0" />
        </div>}
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={notesId}>{t('softwareAdmin.releaseNotes')}</Label>
            <div className="flex flex-wrap gap-1">
              <input hidden ref={fileInput} type="file" accept=".md,.markdown" disabled={busy}
                aria-label={t('softwareAdmin.importMarkdown')} onChange={event => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void importNotes(file)
                }} />
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
                <Upload size={14} aria-hidden />{t('softwareAdmin.importMarkdown')}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy || !notes.trim()} onClick={() => setPreview(!preview)}>
                {t(preview ? 'softwareAdmin.editNotesSource' : 'softwareAdmin.previewNotes')}
              </Button>
            </div>
          </div>
          {preview ? (
            <div id={notesId} className="max-h-64 min-h-32 overflow-auto rounded-sm border p-3">
              <ReleaseNotes content={notes} />
            </div>
          ) : (
            <Textarea id={notesId} value={notes} rows={8} disabled={busy}
              onChange={event => { setNotes(event.target.value); setError('') }} />
          )}
          {replacement !== undefined && <div className="flex flex-wrap items-center gap-2 text-sm">
            <span role="alert">{t('softwareAdmin.replaceNotesPrompt')}</span>
            <Button size="sm" variant="outline" onClick={() => setReplacement(undefined)}>{t('softwareAdmin.keepNotes')}</Button>
            <Button size="sm" onClick={() => {
              setNotes(replacement)
              setReplacement(undefined)
              setPreview(false)
            }}>{t('softwareAdmin.replaceNotes')}</Button>
          </div>}
          {(error || notes.length > MAX_NOTES_LENGTH) && <p role="alert" className="text-sm text-destructive">{error || tooLong}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button disabled={busy || !version.trim() || notes.length > MAX_NOTES_LENGTH}
            onClick={() => onSave(version.trim(), notes.trim() ? notes : '')}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
