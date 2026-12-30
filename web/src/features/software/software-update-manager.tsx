import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { softwareUpdates, type UpdateRelease } from '@/api/software-updates'
import type { SoftwarePackage } from '@/api/types'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { withBasePath } from '@/shared/lib/base-path'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { UpdateArtifacts } from './update-artifacts'
import { updateKey, type UpdateCatalog } from './use-software-update-catalog'

const targets = ['WINDOWS', 'MACOS']
const arches = ['X86_64', 'ARM64', 'X86', 'NOARCH']

export function SoftwareUpdateSourceManager({ appId, appSlug }: { appId: number; appSlug: string }) {
  return <UpdateSourceForm key={appId} appId={appId} appSlug={appSlug} />
}

function UpdateSourceForm({ appId, appSlug }: { appId: number; appSlug: string }) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const storageKey = withBasePath(`/admin/software/${appId}/last-channel`)
  // Remember only a pointer. The current path always comes from the authorized source response.
  const [lastId, setLastId] = useState(() => {
    try { return Number(localStorage.getItem(storageKey)) } catch { return 0 }
  })
  const [editedSlug, setSlug] = useState<string>()
  const [editedProject, setProject] = useState<string>()
  const [target, setTarget] = useState('')
  const source = useQuery({ queryKey: [...updateKey, 'source', appId], queryFn: () => softwareUpdates.source(appId) })
  const published = useQuery({ queryKey: [...updateKey, 'published', appId], queryFn: () => softwareUpdates.published(appId) })
  const mutation = useMutation({ mutationFn: async (operation: () => Promise<unknown>) => operation(), onSuccess: () => cache.invalidateQueries({ queryKey: updateKey }) })
  const channels = source.data?.channels ?? []
  const recent = channels.find(item => item.id === lastId) ?? channels.at(-1)
  const slug = editedSlug ?? recent?.slug ?? 'windows-stable'
  const current = channels.find(item => item.slug === slug.trim())
  const suggested = slug.trim() === 'windows-stable' ? `apps/${appSlug}` : `apps/${appSlug}-${slug.trim()}`
  const taken = (path: string) => channels.some(item => item !== current && item.virtualProjectPath === path)
  const defaultPath = taken(suggested) ? `apps/${appSlug}/${slug.trim()}` : suggested
  const project = editedProject ?? current?.virtualProjectPath ?? defaultPath
  const selected = published.data?.find(release => release.id === Number(target))
  function saveChannel() {
    if (!selected) return
    mutation.mutate(async () => {
      const saved = await softwareUpdates.channel(appId, {
        slug: slug.trim(), virtualProjectPath: project.trim(), targetOs: selected.targetOs,
        targetArch: selected.targetArch, channel: selected.channel, variant: selected.variant, targetReleaseId: selected.id,
      })
      setLastId(saved.id)
      try { localStorage.setItem(storageKey, String(saved.id)) } catch { /* Storage is optional. */ }
      setSlug(saved.slug)
      setProject(undefined)
    })
  }
  return <section className="space-y-3 rounded border p-3">
    <h3 className="font-medium">{t('softwareUpdates.sourceTitle')}</h3>
    <p className="text-sm text-muted-foreground">{t('softwareUpdates.anonymousHint')}</p>
    {source.data && !source.data.anonymousEnabled && <p role="status" className="text-sm">{t('softwareUpdates.sourceDisabled')}</p>}
    <p className="text-sm text-muted-foreground">{t('softwareUpdates.migrationHint')}</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={source.data?.anonymousEnabled ?? false} disabled={!source.data || mutation.isPending} onChange={event => { const enabled = event.currentTarget.checked; mutation.mutate(() => softwareUpdates.anonymous(appId, enabled)) }} />{t('softwareUpdates.anonymous')}</label>
    <fieldset disabled={!source.data || source.isError || mutation.isPending} className="min-w-0 space-y-3">
      <div className="grid gap-3 md:grid-cols-[1fr_1.3fr_1.6fr]">
        <label className="min-w-0 space-y-1 text-sm">{t('softwareUpdates.channelSlug')}
          <Input maxLength={64} value={slug} onChange={event => {
            setSlug(event.target.value)
            setProject(undefined)
          }} />
        </label>
        <div className="min-w-0 space-y-1">
          <label className="block space-y-1 text-sm">{t('softwareUpdates.project')}
            <Input maxLength={512} value={project} onChange={event => setProject(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-x-3 text-xs text-primary">
            {project !== defaultPath && <button type="button" className="min-h-6 hover:underline" onClick={() => setProject(defaultPath)}>{t('softwareUpdates.useDefault')}</button>}
            {current && current.virtualProjectPath !== defaultPath && project !== current.virtualProjectPath && <button type="button" className="min-h-6 hover:underline" onClick={() => setProject(undefined)}>{t('softwareUpdates.useSaved')}</button>}
          </div>
          {taken(project.trim()) && <p className="text-xs text-destructive" role="alert">{t('softwareUpdates.pathTaken')}</p>}
        </div>
        <label className="min-w-0 space-y-1 text-sm">{t('softwareUpdates.target')}
          <select className="block h-[var(--xt-input-height)] w-full rounded-sm border border-input bg-card px-2" value={target} onChange={event => setTarget(event.target.value)}>
            <option value="">{t('softwareUpdates.chooseTarget')}</option>
            {published.data?.map(release => <option key={release.id} value={release.id}>{release.tag} · {release.targetOs}/{release.targetArch} · {release.channel}/{release.variant}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!slug.trim() || !project.trim() || taken(project.trim()) || !selected} onClick={saveChannel}>{t('softwareUpdates.saveChannel')}</Button>
        {recent && slug !== recent.slug && <Button size="sm" variant="ghost" className="h-auto max-w-full whitespace-normal break-all" onClick={() => {
          setSlug(undefined)
          setProject(undefined)
          setTarget('')
        }}>{t('softwareUpdates.useRecent', { slug: recent.slug })}</Button>}
      </div>
    </fieldset>
    <ul className="space-y-2 text-sm">{channels.map(channel => <li key={channel.id} className="flex flex-wrap items-center gap-2">
      <code className="break-all">{channel.slug} → {channel.virtualProjectPath} → {published.data?.find(item => item.id === channel.targetReleaseId)?.tag ?? (channel.targetReleaseId ? '#' + channel.targetReleaseId : '—')}</code>
      <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => {
        setSlug(channel.slug)
        setProject(undefined)
        setTarget(String(channel.targetReleaseId ?? ''))
      }}>{t('softwareUpdates.editChannel')}</Button>
      <Button size="sm" variant="ghost" disabled={mutation.isPending || !channel.targetReleaseId} onClick={() => mutation.mutate(() => softwareUpdates.channel(appId, { ...channel, targetReleaseId: undefined }))}>{t('softwareUpdates.clearTarget')}</Button>
    </li>)}</ul>
    {source.data?.channels.map(channel => {
      const release = published.data?.find(item => item.id === channel.targetReleaseId)
      if (!release) return null
      const base = new URL(withBasePath(`/updates/${encodeURIComponent(appSlug)}/${encodeURIComponent(channel.slug)}/`), window.location.origin).href
      const file = release.protocol === 'BAIZE' ? 'latest.json' : `${release.channel === 'stable' ? 'latest' : 'preview'}${release.targetOs === 'MACOS' ? '-mac' : ''}.yml`
      const configuration = release.protocol === 'BAIZE'
        ? `BAIZELINGTAI_UPDATE_FEED_URL=${base}${file}`
        : JSON.stringify({ provider: 'generic', url: base, ...(release.channel === 'preview' ? { channel: 'preview' } : {}) }, null, 2)
      const host = new URL(withBasePath('/'), window.location.origin).href
      const projectParts = channel.virtualProjectPath.split('/')
      const candidates = release.assets?.filter(asset => asset.role === 'METADATA'
        && (asset.relativePath === file || asset.relativePath.endsWith(`/${file}`))) ?? []
      const metadata = candidates.length === 1 ? candidates[0] : undefined
      const artifactPath = metadata?.relativePath.includes('/') ? metadata.relativePath.slice(0, metadata.relativePath.lastIndexOf('/')) : ''
      return <div key={channel.id} className="space-y-2 rounded border p-3 text-sm">
        <strong>{channel.slug} · {release.targetOs}/{release.targetArch} · {release.channel}/{release.variant}</strong>
        <label className="block">{t('softwareUpdates.feedUrl')}<Input readOnly value={`${base}${file}`} /></label>
        <pre className="overflow-x-auto rounded bg-muted p-2">{configuration}</pre>
        {release.protocol === 'ELECTRON' && release.channel === 'preview' && <p className="text-muted-foreground">{t('softwareUpdates.previewHint')}</p>}
        {release.protocol === 'ELECTRON' && release.channel === 'stable' && !metadata && <p className="text-muted-foreground">{t('softwareUpdates.gitlabMetadataRequired')}</p>}
        {release.protocol === 'ELECTRON' && release.channel === 'stable' && metadata && <>
          <p className="text-muted-foreground">{t('softwareUpdates.gitlabConfiguration')}</p>
          <pre className="overflow-x-auto rounded bg-muted p-2">{JSON.stringify({ provider: 'gitlab', baseUrl: host.replace(/\/$/, ''), owner: projectParts.slice(0, -1).join('/'), repo: projectParts.at(-1), artifactPath }, null, 2)}</pre>
        </>}
      </div>
    })}
    {(source.error || published.error || mutation.error) && <p role="alert" className="text-sm text-destructive">{(source.error || published.error || mutation.error)?.message}</p>}
  </section>
}

/** Only prefill versions that can also form a valid v-prefixed update tag. */
function machineVersion(value: string) {
  const version = value.trim().replace(/^[vV]/, '')
  if (version.length > 254) return ''
  const number = '(?:0|[1-9][0-9]*)'
  const pre = '(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)'
  const semver = new RegExp(`^${number}[.]${number}[.]${number}(?:-${pre}(?:[.]${pre})*)?(?:[+][0-9A-Za-z-]+(?:[.][0-9A-Za-z-]+)*)?$`)
  return semver.test(version) ? version : ''
}

function suggestedTarget(packages: SoftwarePackage[]) {
  const targets = packages.flatMap(pkg => {
    if (pkg.status !== 'PUBLISHED' || !pkg.confirmedBy) return []
    const os = pkg.targetOs.toUpperCase()
    const arch = pkg.targetArch.toUpperCase()
    const format = pkg.format.toUpperCase()
    if (!arches.includes(arch)) return []
    if (os === 'WINDOWS' && arch === 'X86_64' && format === 'ZIP') return [{ os, arch, protocol: 'BAIZE' }]
    if ((os === 'WINDOWS' && format === 'EXE') || (os === 'MACOS' && ['ZIP', 'DMG'].includes(format))) {
      return [{ os, arch, protocol: 'ELECTRON' }]
    }
    return []
  })
  const first = targets[0]
  return first && targets.every(item => item.os === first.os && item.arch === first.arch && item.protocol === first.protocol)
    ? first : { os: 'WINDOWS', arch: 'X86_64', protocol: 'ELECTRON' }
}

export function SoftwareUpdateManager({ entry, catalog, onUploadInstaller }: {
  entry: UpdateCatalog[number]
  catalog: UpdateCatalog
  onUploadInstaller?: (file: File, snapshot: UpdateRelease) => void
}) {
  const { t } = useTranslation()
  const { release, snapshots, pendingMetadata, error } = entry
  if (pendingMetadata && !snapshots.length && !error) return null
  return <section className="space-y-3 border-t pt-3">
    <h3 className="font-medium">{t('softwareUpdates.title')}</h3>
    {pendingMetadata
      ? <p className="text-sm text-muted-foreground">{t('softwareUpdates.pendingDraft')}</p>
      : <CreateUpdateDraft entry={entry} catalog={catalog} />}
    {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
    {snapshots.map(snapshot => <Snapshot key={snapshot.id} snapshot={snapshot} packages={release.packages}
      pendingMetadata={pendingMetadata} onUploadInstaller={onUploadInstaller && (file => onUploadInstaller(file, snapshot))} />)}
  </section>
}

function CreateUpdateDraft({ entry, catalog }: { entry: UpdateCatalog[number]; catalog: UpdateCatalog }) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const { release } = entry
  const [version, setVersion] = useState(() => machineVersion(release.displayVersion))
  const [target, setTarget] = useState<ReturnType<typeof suggestedTarget>>()
  const { os, arch, protocol } = target ?? suggestedTarget(release.packages)
  const [channel, setChannel] = useState(() => version.split('+')[0].includes('-') ? 'preview' : 'stable')
  const [variant, setVariant] = useState('default')
  const [piVersion, setPiVersion] = useState('')
  const identity = { machineVersion: version, targetOs: os, targetArch: arch, channel, variant }
  const conflict = catalog.flatMap(owner => owner.snapshots.map(snapshot => ({ owner, snapshot })))
    .find(({ snapshot }) => snapshot.machineVersion === version && snapshot.targetOs === os &&
      snapshot.targetArch === arch && snapshot.channel === channel && snapshot.variant === variant)
  const create = useMutation({
    mutationFn: () => softwareUpdates.create({
      catalogReleaseId: release.id, ...identity, tag: `v${version}`, protocol,
      piVersion: protocol === 'BAIZE' ? piVersion : undefined,
    }),
    onSettled: () => cache.invalidateQueries({ queryKey: updateKey }),
  })
  const select = (label: string, value: string, values: string[], change: (value: string) => void) => (
    <label className="space-y-1 text-sm">{t(`softwareUpdates.${label}`)}
      <select className="block w-full rounded border bg-background p-2" value={value} onChange={event => change(event.target.value)}>
        {values.map(item => <option key={item}>{item}</option>)}
      </select>
    </label>
  )
  return <>
    <p className="text-sm text-muted-foreground">{t('softwareUpdates.immutableHint')}</p>
    <p className="text-sm text-muted-foreground">{t('softwareUpdates.nativeFormats')}</p>
    <fieldset disabled={create.isPending} onChange={() => create.reset()} className="grid min-w-0 gap-3 sm:grid-cols-3">
      <label className="text-sm">{t('softwareUpdates.machineVersion')}<Input value={version} onChange={event => setVersion(event.target.value)} placeholder="1.2.3" /></label>
      {select('os', os, protocol === 'BAIZE' ? ['WINDOWS'] : targets, os => setTarget({ os, arch, protocol }))}
      {select('arch', arch, protocol === 'BAIZE' ? ['X86_64'] : arches, arch => setTarget({ os, arch, protocol }))}
      {select('channel', channel, ['stable', 'preview'], setChannel)}
      <label className="text-sm">{t('softwareUpdates.variant')}<Input value={variant} onChange={event => setVariant(event.target.value)} /></label>
      {select('protocol', protocol, ['ELECTRON', 'BAIZE'], protocol => setTarget(protocol === 'BAIZE'
        ? { os: 'WINDOWS', arch: 'X86_64', protocol } : { os, arch, protocol }))}
      {protocol === 'BAIZE' && <label className="text-sm">{t('softwareUpdates.piVersion')}<Input value={piVersion} onChange={event => setPiVersion(event.target.value)} /></label>}
    </fieldset>
    {conflict ? (
      <a className="block break-words text-sm text-primary underline" href={`#update-snapshot-${conflict.snapshot.id}`}>
        {t('softwareUpdates.showConflict', {
          version: conflict.owner.pendingMetadata ? t('softwareAdmin.pendingMetadata') : conflict.owner.release.displayVersion,
          id: conflict.snapshot.id, status: t(`publicationLabels.states.${conflict.snapshot.status}`),
        })}
      </a>
    ) : <>
      <Button size="sm" disabled={create.isPending || !version || !variant || (protocol === 'BAIZE' && !piVersion)} onClick={() => create.mutate()}>
        {t('softwareUpdates.create')}
      </Button>
      {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
    </>}
  </>
}

function Snapshot({ snapshot, packages, pendingMetadata, onUploadInstaller }: {
  snapshot: UpdateRelease
  packages: SoftwarePackage[]
  pendingMetadata: boolean
  onUploadInstaller?: (file: File) => void
}) {
  const { t } = useTranslation()
  const cache = useQueryClient()
  const [validatedAssetIds, setValidatedAssetIds] = useState<string | null>(null)
  const assetIds = snapshot.assets.map(asset => asset.id).join(',')
  const mutation = useMutation({
    mutationFn: (operation: () => Promise<unknown>) => operation(),
    onSettled: () => cache.invalidateQueries({ queryKey: updateKey }),
  })
  const draft = snapshot.status === 'DRAFT'
  return <article id={`update-snapshot-${snapshot.id}`} tabIndex={-1} className="scroll-mt-20 space-y-3 rounded border p-3 target:border-primary">
    <div className="flex flex-wrap items-center gap-3 break-all text-sm">
      <strong>{snapshot.tag}</strong>
      <span>#{snapshot.id} · {snapshot.targetOs}/{snapshot.targetArch} · {snapshot.channel} · {snapshot.variant} · {snapshot.protocol}</span>
      <span>{t(`publicationLabels.states.${snapshot.status}`)}</span>
      {draft && <Dialog>
        <DialogTrigger asChild><Button size="sm" variant="ghost" disabled={mutation.isPending} className="ms-auto text-destructive">{t('softwareUpdates.deleteDraft')}</Button></DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('softwareUpdates.deleteDraft')}</DialogTitle>
            <DialogDescription>{t('softwareUpdates.deleteDescription', { tag: snapshot.tag, id: snapshot.id })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">{t('common.cancel')}</Button></DialogClose>
            <DialogClose asChild><Button variant="destructive" disabled={mutation.isPending} onClick={() => mutation.mutate(() => softwareUpdates.deleteDraft(snapshot.id))}>{t('softwareUpdates.confirmDelete')}</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </div>
    <ul className="space-y-1 text-sm">{snapshot.assets.map(asset => (
      <li key={asset.id} className="flex flex-wrap items-center gap-2">
        <code className="break-all">{asset.relativePath}</code>
        <span>{t(`publicationLabels.roles.${asset.role}`)} · {asset.byteSize} {t('publicationLabels.bytes')}</span>
        {asset.confirmedInstallerFamily === 'NSIS' && <span>{t('softwareUpdates.nsisConfirmedBy', { actor: asset.installerFamilyConfirmedBy, at: asset.installerFamilyConfirmedAt })}</span>}
        {draft && <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => mutation.mutate(() => softwareUpdates.remove(snapshot.id, asset.id))}>{t('softwareUpdates.remove')}</Button>}
      </li>
    ))}</ul>
    {draft && !pendingMetadata && <>
      <UpdateArtifacts snapshot={snapshot} packages={packages} pending={mutation.isPending} run={mutation.mutate} onUploadInstaller={onUploadInstaller} />
      <Button size="sm" variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate(async () => { await softwareUpdates.action(snapshot.id, 'validate'); setValidatedAssetIds(assetIds) })}>{t('softwareUpdates.validate')}</Button>{' '}
      <Button size="sm" disabled={mutation.isPending} onClick={() => mutation.mutate(() => softwareUpdates.action(snapshot.id, 'publish'))}>{t('softwareUpdates.publish')}</Button>
      {validatedAssetIds === assetIds && <p role="status" className="text-sm">{t('softwareUpdates.valid')}</p>}
    </>}
    {snapshot.status === 'PUBLISHED' && <Button size="sm" variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate(() => softwareUpdates.action(snapshot.id, 'withdraw'))}>{t('softwareUpdates.withdraw')}</Button>}
    {mutation.error && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
  </article>
}
