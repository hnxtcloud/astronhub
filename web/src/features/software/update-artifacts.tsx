import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { softwareUpdates, type UpdateRelease } from '@/api/software-updates'
import type { SoftwarePackage } from '@/api/types'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { artifactRole, installerDigest, installerReferences, matchesFormat, matchesTarget } from './update-artifact-files'

interface Props {
  snapshot: UpdateRelease
  packages: SoftwarePackage[]
  pending: boolean
  run: (operation: () => Promise<unknown>) => void
  onUploadInstaller?: (file: File) => void
}

interface Selection {
  files: File[]
  installer?: File
  digest?: string
  references: string[]
}

const empty: Selection = { files: [], references: [] }
const roles = ['METADATA', 'BLOCKMAP', 'CHECKSUM', 'SIGNATURE', 'OTHER']

export function UpdateArtifacts({ snapshot, packages, pending, run, onUploadInstaller }: Props) {
  const { t } = useTranslation()
  const [packageId, setPackageId] = useState<string>()
  const [customPath, setCustomPath] = useState<string>()
  const [confirmed, setConfirmed] = useState<number>()
  const [uploadPath, setUploadPath] = useState('')
  const [role, setRole] = useState('AUTO')
  const [selection, setSelection] = useState(empty)
  const [completed, setCompleted] = useState<File[]>([])
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const { files, references, installer, digest } = selection
  const eligible = packages.filter(pkg => matchesTarget(snapshot, pkg))
  const sameBytes = (pkg: SoftwarePackage) => pkg.byteSize === installer?.size && pkg.sha256.toLowerCase() === digest
  const candidates = installer ? eligible.filter(sameBytes) : eligible
  const unfinished = installer && packages.find(pkg => pkg.status === 'DRAFT' && sameBytes(pkg))
  const named = candidates.filter(pkg => references.some(path => path.split('/').pop() === pkg.fileName))
  const suggested = candidates.length === 1 ? candidates[0] : named.length === 1 ? named[0] : undefined
  const selected = packageId === undefined ? suggested : candidates.find(pkg => String(pkg.id) === packageId)
  const requiresNsis = snapshot.protocol === 'ELECTRON' && snapshot.targetOs === 'WINDOWS'
  const directory = files.length === 1 ? uploadPath.slice(0, uploadPath.lastIndexOf('/') + 1)
    : uploadPath ? uploadPath.replace(/\/?$/, '/') : ''
  const paths = selected ? references.filter(path => path.toLowerCase().endsWith('.' + selected.format.toLowerCase())) : []
  const reference = paths.length === 1 ? paths[0] : paths.find(path => path.split('/').pop() === selected?.fileName)
  const suggestedPath = reference ?? installer?.name
  const existing = selected && snapshot.assets.find(asset => asset.packageRevisionId === selected.id)
  const path = customPath ?? (suggestedPath ? directory + suggestedPath : existing?.relativePath ?? selected?.fileName ?? '')
  const linked = !!selected && snapshot.assets.some(asset => asset.packageRevisionId === selected.id && asset.relativePath === path)
  const canLink = selected && path.trim() && !linked && (!requiresNsis || confirmed === selected.id)
  const uploads = files.filter(file => file !== installer && !completed.includes(file)).map(file => {
    const useRole = role === 'AUTO' ? artifactRole(file) : role
    const adjacent = reference && useRole === 'BLOCKMAP' && file.name === reference.split('/').pop() + '.blockmap'
    const destination = adjacent ? path + '.blockmap' : directory + file.name
    return { file, path: files.length === 1 && uploadPath ? uploadPath : destination, role: useRole }
  })

  async function chooseFiles(files: File[], useRole: string) {
    setSelection(empty)
    setCompleted([])
    setError('')
    setConfirmed(undefined)
    setReading(true)
    try {
      const installers = files.filter(file => artifactRole(file) === 'INSTALLER')
      if (installers.length > 1) {
        setError('singleInstaller')
        return
      }
      const local = installers[0]
      if (local && !matchesFormat(snapshot, local.name.slice(local.name.lastIndexOf('.') + 1).toUpperCase())) {
        setError('incompatibleInstaller')
        return
      }
      const manifests = files.filter(file => artifactRole(file) === 'METADATA')
      const refs = manifests.length === 1 && (useRole === 'AUTO' || useRole === 'METADATA')
        ? await installerReferences(manifests[0], snapshot) : []
      const hash = local ? await installerDigest(local) : undefined
      if (local || refs.length) {
        setPackageId(undefined)
        setCustomPath(undefined)
      }
      setSelection({ files, installer: local, digest: hash, references: refs })
    } catch {
      setError('readArtifactsFailed')
    } finally {
      setReading(false)
    }
  }

  function clearFiles() {
    setSelection(empty)
    setCompleted([])
    setError('')
    setUploadPath('')
    setRole('AUTO')
    if (input.current) input.current.value = ''
  }

  async function link() {
    if (!selected || !canLink) return
    await softwareUpdates.link(snapshot.id, selected.id, path, requiresNsis ? 'NSIS' : undefined)
    setConfirmed(undefined)
  }

  async function upload() {
    if (installer && !linked) await link()
    for (const item of uploads) {
      await softwareUpdates.upload(snapshot.id, item.path, item.role, item.file)
      // Keep only the remaining work visible on a failed batch, including the original directory.
      setCompleted(done => [...done, item.file])
    }
    if (selected && (reference || installer)) {
      setPackageId(String(selected.id))
      setCustomPath(path)
    }
    clearFiles()
  }

  return <fieldset className="min-w-0 space-y-3 text-sm" disabled={pending || reading}>
    {!installer && !eligible.length && <p className="text-muted-foreground">{t('softwareUpdates.noMatchingInstaller')}</p>}
    {installer && !candidates.length && (unfinished
      ? <p>{t('softwareUpdates.finishInstaller', { id: unfinished.id })}</p>
      : <div className="flex flex-wrap items-center gap-2">
        <span role="alert">{t('softwareUpdates.digestMismatch')}</span>
        {onUploadInstaller && <Button size="sm" onClick={() => onUploadInstaller(installer)}>{t('softwareUpdates.uploadInstaller')}</Button>}
      </div>)}
    {candidates.length > 0 && <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1">{t('softwareUpdates.installer')}
          <select className="block w-full rounded border bg-background p-2" value={selected?.id ?? ''} onChange={event => {
            if (event.target.value !== String(selected?.id)) setCustomPath(undefined)
            setPackageId(event.target.value)
            setConfirmed(undefined)
          }}>
            <option value="">{t('softwareUpdates.chooseInstaller')}</option>
            {candidates.map(pkg => <option key={pkg.id} value={pkg.id}>{pkg.fileName} (#{pkg.id})</option>)}
          </select>
        </label>
        <label className="min-w-0 flex-1">{t('softwareUpdates.path')}
          <Input value={path} onChange={event => setCustomPath(event.target.value)} placeholder="dist/app.zip" />
        </label>
        {!installer && <Button size="sm" disabled={!canLink} onClick={() => run(link)}>{t('softwareUpdates.link')}</Button>}
      </div>
      {requiresNsis && !linked && <label className="flex items-center gap-2">
        <input type="checkbox" disabled={!selected} checked={!!selected && confirmed === selected.id}
          onChange={event => setConfirmed(event.currentTarget.checked ? selected?.id : undefined)} />
        {t('softwareUpdates.confirmNsis')}
      </label>}
    </>}
    <p className="text-xs text-muted-foreground">{t('softwareUpdates.uploadHint')}</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 max-w-full">{t('softwareUpdates.files')}
        <input ref={input} type="file" multiple onChange={event => void chooseFiles(Array.from(event.target.files ?? []), role)} className="block w-full max-w-xs text-sm" />
      </label>
      <label>{t('softwareUpdates.role')}
        <select className="block rounded border bg-background p-2" disabled={completed.length > 0} value={role} onChange={event => {
          setRole(event.target.value)
          if (input.current?.files?.length) void chooseFiles(Array.from(input.current.files), event.target.value)
        }}>
          <option value="AUTO">{t('softwareUpdates.autoRole')}</option>
          {roles.map(value => <option key={value} value={value}>{t(`publicationLabels.roles.${value}`)}</option>)}
        </select>
      </label>
      <label className="grow">{t('softwareUpdates.uploadPath')}
        <Input value={uploadPath} onChange={event => setUploadPath(event.target.value)} />
      </label>
      <Button size="sm" disabled={reading || !files.length || (installer && !linked ? !canLink : !uploads.length)} onClick={() => run(upload)}>
        {t(installer && !linked ? 'softwareUpdates.linkAndUpload' : 'softwareUpdates.upload')}
      </Button>
      {(files.length > 0 || error) && <Button size="sm" variant="ghost" onClick={clearFiles}>{t('softwareUpdates.clearSelection')}</Button>}
    </div>
    {reading && <p role="status">{t('softwareUpdates.readingArtifacts')}</p>}
    {error && <p role="alert" className="text-destructive">{t(`softwareUpdates.${error}`)}</p>}
    {uploads.length > 0 && <ul className="break-all text-xs text-muted-foreground">
      {uploads.map((item, i) => <li key={i}>{item.path} · {t(`publicationLabels.roles.${item.role}`)}</li>)}
    </ul>}
  </fieldset>
}
