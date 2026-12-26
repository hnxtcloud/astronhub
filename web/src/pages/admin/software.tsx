import { ApplicationIcon } from '@/shared/components/application-icon'
import { SoftwareIconEditor } from '@/features/software/software-icon-editor'
import { SoftwareDeletionControl } from '@/features/software/management-controls'
import { KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { formatLocalDateTime } from '@/shared/lib/date-time'
import { Card } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Button } from '@/shared/ui/button'
import { Label } from '@/shared/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  normalizeSelectValue,
} from '@/shared/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/shared/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/dialog'
import { Pagination } from '@/shared/components/pagination'
import {
  runChunkedUpload,
  useAdminSoftwareApps,
  useCreateSoftwareApp,
  useUpdateSoftwareApp,
  useCreateSoftwareRelease,
  useUpdateSoftwareReleaseNotes,
  useSetPackageStatus,
  usePackageMetadataPreview,
  useConfirmPackageMetadata,
  useSetSoftwareAppStatus,
  useSetSoftwareGuestAccess,
  useSetSoftwareCliCommand,
  useSoftwareCategories,
  useSoftwareReleases,
} from '@/features/software/use-software-queries'

import type { SoftwareAppAdminSummary, SoftwarePackage, SoftwareRelease } from '@/api/types'
import type { UpdateRelease } from '@/api/software-updates'
import { SoftwareUpdateManager, SoftwareUpdateSourceManager } from '@/features/software/software-update-manager'
import { useSoftwareUpdateCatalog } from '@/features/software/use-software-update-catalog'
import { SoftwarePublisherManager } from '@/features/software/software-publisher-manager'
import { withBasePath } from '@/shared/lib/base-path'
import { softwareApi } from '@/api/client'
import { toast } from '@/shared/lib/toast'
import { extractWindowsSoftwareIcon } from '@/features/software/windows-exe-icon'

const ALL_STATUS = '__all__'


const TARGET_OSES = ['WINDOWS', 'LINUX', 'MACOS']
const TARGET_ARCHES = ['X86_64', 'ARM64', 'X86', 'NOARCH']

/**
 * Admin catalog management: applications, releases, and package revisions.
 * Package binaries arrive through the chunked upload session; lifecycle
 * actions follow the confirm → publish state machine.
 */
export function AdminSoftwarePage() {
  const { t, i18n } = useTranslation()
  const initial = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
  const [search, setSearch] = useState(initial.get('slug') ?? '')
  const [searchInput, setSearchInput] = useState(initial.get('slug') ?? '')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(0)
  const [createAppOpen, setCreateAppOpen] = useState(false)
  const [selectedApp, setSelectedApp] = useState<SoftwareAppAdminSummary | null>(null)

  const { data, isLoading } = useAdminSoftwareApps({
    keyword: search || undefined,
    status: statusFilter || undefined,
    page,
    size: 20,
  })
  const categories = useSoftwareCategories()
  const createApp = useCreateSoftwareApp()
  const setAppStatus = useSetSoftwareAppStatus()
  const setGuestAccess = useSetSoftwareGuestAccess()

  const apps = data?.items ?? []
  const activeApp = selectedApp ?? apps.find(app => app.id === Number(initial.get('appId')))
  useEffect(() => {
    const refreshed = data?.items.find(app => app.id === selectedApp?.id)
    if (!refreshed) return
    // Keep the managed application in sync with catalog refetches so replaced
    // icons and other server-side edits immediately refresh the detail header.
    setSelectedApp(current => current?.id === refreshed.id ? { ...current, ...refreshed } : current)
  }, [data, selectedApp?.id])
  const changingActiveApp = activeApp != null && setGuestAccess.variables?.appId === activeApp.id
  const totalElements = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(totalElements / 20))

  useEffect(() => {
    setPage(0)
  }, [search, statusFilter])

  const applySearch = () => setSearch(searchInput.trim())
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') applySearch()
  }

  const formatDate = (iso: string) => formatLocalDateTime(iso, i18n.language)
  const statusLabel = (status: string) => t(`softwareAdmin.status.${status}`, status)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t('softwareAdmin.title')}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <a className="text-sm font-medium text-primary hover:underline" href={withBasePath('/dashboard/publish?tab=SOFTWARE')}>{t('publication.new')}</a>
          <Button variant="outline" onClick={() => setCreateAppOpen(true)}>{t('softwareAdmin.createApp')}</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder={t('softwareAdmin.searchPlaceholder')}
          className="w-64"
        />
        <Select value={statusFilter || ALL_STATUS} onValueChange={(value) => setStatusFilter(normalizeSelectValue(value) === ALL_STATUS ? '' : (normalizeSelectValue(value) ?? ''))}>
          <SelectTrigger className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_STATUS}>{t('softwareAdmin.allStatuses')}</SelectItem>
            <SelectItem value="DRAFT">{statusLabel('DRAFT')}</SelectItem>
            <SelectItem value="PUBLISHED">{statusLabel('PUBLISHED')}</SelectItem>
            <SelectItem value="TAKEN_DOWN">{statusLabel('TAKEN_DOWN')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('softwareAdmin.app')}</TableHead>
              <TableHead>{t('softwareAdmin.category')}</TableHead>
              <TableHead>{t('softwareAdmin.status')}</TableHead>
              <TableHead>{t('softwareAdmin.updatedAt')}</TableHead>
              <TableHead className="text-right">{t('softwareAdmin.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">
                  {t('common.loading')}
                </TableCell>
              </TableRow>
            ) : apps.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">
                  {t('softwareAdmin.empty')}
                </TableCell>
              </TableRow>
            ) : (
              apps.map((app) => (
                <TableRow key={app.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <ApplicationIcon type="SOFTWARE" slug={app.slug} appId={app.id} iconVersion={app.iconVersion} size="row" />
                      <div>
                        <div className="font-medium">{app.name}</div>
                        <div className="font-mono text-xs text-muted-foreground">@{app.slug}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">{app.categoryName ?? '—'}</TableCell>
                  <TableCell className="text-sm">{statusLabel(app.status)}</TableCell>
                  <TableCell className="text-sm">{formatDate(app.updatedAt)}</TableCell>
                  <TableCell className="space-x-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => setSelectedApp(app)}>
                      {t('softwareAdmin.manage')}
                    </Button>
                    {app.status === 'PUBLISHED' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={setAppStatus.isPending}
                        onClick={() => setAppStatus.mutate({ appId: app.id, action: 'takedown' })}
                      >
                        {t('softwareAdmin.takedown')}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={setAppStatus.isPending}
                        onClick={() =>
                          setAppStatus.mutate({
                            appId: app.id,
                            action: app.status === 'TAKEN_DOWN' ? 'restore' : 'publish',
                          })
                        }
                      >
                        {app.status === 'TAKEN_DOWN'
                          ? t('softwareAdmin.restore')
                          : t('softwareAdmin.publish')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {totalPages > 1 ? (
          <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
        ) : null}
      </Card>

      {activeApp && (
        <>
          <Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-center gap-3 border-b pb-4">
              <ApplicationIcon type="SOFTWARE" slug={activeApp.slug} appId={activeApp.id} iconVersion={activeApp.iconVersion} />
              <div className="min-w-0 flex-1">
                <div className="break-words font-semibold">{activeApp.name}</div>
                <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
                  {activeApp.description || t('softwareAdmin.noDescription')}
                </p>
              </div>
              <SoftwareDescriptionEditor key={`${activeApp.id}-${activeApp.description ?? ''}`} app={activeApp}
                onSaved={updated => setSelectedApp(updated)} />
              <SoftwareIconEditor key={activeApp.id} app={activeApp}
                onSaved={updated => setSelectedApp(app => app?.id === updated.id ? updated : app)} />
            </div>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="accent-primary"
                checked={changingActiveApp && setGuestAccess.isPending
                  ? setGuestAccess.variables.enabled : activeApp.guestAccessEnabled}
                disabled={setGuestAccess.isPending}
                aria-describedby="software-guest-access-hint"
                onChange={event => setGuestAccess.mutate({ appId: activeApp.id, enabled: event.currentTarget.checked }, {
                  onSuccess: data => setSelectedApp(app => app?.id === activeApp.id
                    ? { ...app, guestAccessEnabled: data.enabled } : app),
                })} />
              {t('softwareAdmin.guestAccess')}
            </label>
            <p id="software-guest-access-hint" className="text-sm text-muted-foreground">{t('softwareAdmin.guestAccessHint')}</p>
            {changingActiveApp && setGuestAccess.error && (
              <p role="alert" className="text-sm text-destructive">{setGuestAccess.error.message}</p>
            )}
            <CliCommandSetting key={activeApp.id} app={activeApp}
              onSaved={updated => setSelectedApp(app => app?.id === updated.id ? updated : app)} />
          </Card>
          <AppReleaseManager key={activeApp.id} appId={activeApp.id} appSlug={activeApp.slug} appName={activeApp.name}
            formatDate={formatDate} />
        </>
      )}

      <CreateAppDialog
        open={createAppOpen}
        onOpenChange={setCreateAppOpen}
        categories={categories.data ?? []}
        pending={createApp.isPending}
        onCreate={(request) =>
          createApp.mutate(request, { onSuccess: () => setCreateAppOpen(false) })
        }
      />

    </div>
  )
}

function SoftwareDescriptionEditor(props: {
  app: SoftwareAppAdminSummary
  onSaved: (app: SoftwareAppAdminSummary) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [description, setDescription] = useState(props.app.description ?? '')
  const save = useUpdateSoftwareApp()

  const submit = () => {
    save.mutate({
      appId: props.app.id,
      request: {
        name: props.app.name,
        description: description.trim() || undefined,
        iconObjectKey: props.app.iconObjectKey ?? undefined,
        categoryCode: props.app.categoryCode ?? undefined,
      },
    }, {
      onSuccess: app => {
        // The profile endpoint returns the public summary. Keep admin-only
        // fields from the selected row until the admin list refetch completes.
        props.onSaved({ ...props.app, description: app.description })
        setOpen(false)
      },
    })
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => {
        setDescription(props.app.description ?? '')
        setOpen(true)
      }}>
        {t('softwareAdmin.editDescription')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('softwareAdmin.editDescription')}</DialogTitle>
            <DialogDescription>{t('softwareAdmin.editDescriptionDescription', { name: props.app.name })}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="software-app-description-edit">{t('softwareAdmin.description')}</Label>
            <Textarea
              id="software-app-description-edit"
              value={description}
              maxLength={20000}
              rows={8}
              onChange={event => setDescription(event.target.value)}
            />
          </div>
          {save.error ? <p role="alert" className="text-sm text-destructive">{save.error.message}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={submit} disabled={save.isPending}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function CliCommandSetting({ app, onSaved }: { app: SoftwareAppAdminSummary; onSaved: (app: SoftwareAppAdminSummary) => void }) {
  const { t } = useTranslation()
  const save = useSetSoftwareCliCommand()
  const [draft, setDraft] = useState<string>()
  const value = draft ?? app.cliCommand ?? ''
  const invalid = !!value && (!/^[a-z][a-z0-9_-]{0,63}$/.test(value)
    || /^(con|prn|aux|nul|com\d|lpt\d|xthub|xthub-cli|astronhub)$/.test(value))
  return <div className="space-y-2 border-t pt-3">
    <Label htmlFor="software-cli-command">{t('softwareAdmin.cliCommand')}</Label>
    <div className="flex items-center gap-2">
      <Input id="software-cli-command" value={value} disabled={save.isPending} placeholder="rtk"
        maxLength={64} className="max-w-xs font-mono" aria-invalid={invalid}
        aria-describedby="software-cli-hint" onChange={event => setDraft(event.target.value)} />
      <Button variant="outline" disabled={invalid || value === (app.cliCommand ?? '') || save.isPending}
        onClick={() => save.mutate({ appId: app.id, cliCommand: value || null }, {
          onSuccess: updated => { setDraft(undefined); onSaved(updated) },
        })}>{t('common.save')}</Button>
    </div>
    <p id="software-cli-hint" className="text-sm text-muted-foreground">{t('softwareAdmin.cliHint')}</p>
    {(invalid || save.error) && <p role="alert" className="text-sm text-destructive">
      {invalid ? t('softwareAdmin.cliInvalid') : save.error?.message}
    </p>}
  </div>
}

function CreateAppDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  categories: { code: string; name: string }[]
  pending: boolean
  onCreate: (request: { slug: string; name: string; description?: string; categoryCode?: string }) => void
}) {
  const { t } = useTranslation()
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [categoryCode, setCategoryCode] = useState('')

  const submit = () => {
    if (!slug.trim() || !name.trim()) return
    props.onCreate({
      slug: slug.trim(),
      name: name.trim(),
      description: description.trim() || undefined,
      categoryCode: categoryCode || undefined,
    })
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('softwareAdmin.createApp')}</DialogTitle>
          <DialogDescription>{t('softwareAdmin.createAppDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="software-app-slug">{t('softwareAdmin.slug')}</Label>
            <Input
              id="software-app-slug"
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="visual-studio-code"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="software-app-name">{t('softwareAdmin.name')}</Label>
            <Input id="software-app-name" value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="software-app-description">{t('softwareAdmin.description')}</Label>
            <Textarea
              id="software-app-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
            />
          </div>
          <div className="space-y-2">
            <Label>{t('softwareAdmin.category')}</Label>
            <Select value={categoryCode || '__none__'} onValueChange={(value) => setCategoryCode(normalizeSelectValue(value) === '__none__' ? '' : (normalizeSelectValue(value) ?? ''))}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t('softwareAdmin.noCategory')}</SelectItem>
                {props.categories.map((category) => (
                  <SelectItem key={category.code} value={category.code}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} disabled={props.pending || !slug.trim() || !name.trim()}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AppReleaseManager(props: {
  appId: number
  appSlug: string
  appName: string
  formatDate: (iso: string) => string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const releases = useSoftwareReleases(props.appId)
  const createRelease = useCreateSoftwareRelease()
  const updateReleaseNotes = useUpdateSoftwareReleaseNotes()
  const publishSearch = new URLSearchParams({ tab: 'SOFTWARE', appId: String(props.appId), slug: props.appSlug, name: props.appName })
  const setPackageStatus = useSetPackageStatus()
  const [createReleaseOpen, setCreateReleaseOpen] = useState(false)
  const [editRelease, setEditRelease] = useState<SoftwareRelease | null>(null)
  const [uploadTarget, setUploadTarget] = useState<{ id?: number; file?: File; snapshot?: UpdateRelease } | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<SoftwarePackage | null>(null)

  const catalog = useSoftwareUpdateCatalog(releases.data ?? [])
  const statusLabel = (status: string) => t(`softwareAdmin.status.${status}`, status)

  const afterPackageChange = () => {
    queryClient.invalidateQueries({ queryKey: ['software'] })
  }

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {t('softwareAdmin.releasesOf', { name: props.appName })}
        </h2>
        <a className="text-sm font-medium text-primary hover:underline" href={withBasePath(`/dashboard/publish?${publishSearch}`)}>
          {t('publication.update')}
        </a>
        <Button variant="outline" onClick={() => setUploadTarget({})}>{t('softwareAdmin.uploadPackage')}</Button>
          <Button size="sm" variant="outline" onClick={() => setCreateReleaseOpen(true)}>
          {t('softwareAdmin.createRelease')}
        </Button>
      </div>

      <SoftwareUpdateSourceManager appId={props.appId} appSlug={props.appSlug} />
      <SoftwarePublisherManager key={props.appId} appId={props.appId} />

      {releases.isLoading ? (
        <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
      ) : catalog.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('softwareAdmin.noReleases')}</p>
      ) : (
        catalog.map((entry) => {
          const { release, pendingMetadata } = entry
          return (
          <div key={release.id} className="space-y-2 rounded-md border p-3">
            <div className="flex items-baseline justify-between">
              <div>
                <div className="font-medium">{pendingMetadata ? t('softwareAdmin.pendingMetadata') : release.displayVersion}</div>
                {!pendingMetadata && release.releaseNotes ? (
                  <p className="mt-1 max-w-3xl whitespace-pre-line text-sm text-muted-foreground">{release.releaseNotes}</p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {!pendingMetadata && (
                  <Button size="sm" variant="ghost" onClick={() => setEditRelease(release)}>
                    {t('softwareAdmin.editReleaseNotes')}
                  </Button>
                )}
                <div className="text-xs text-muted-foreground">
                  {release.publishedAt ? props.formatDate(release.publishedAt) : ''}
                </div>
              </div>
            </div>
            {!pendingMetadata && <Button size="sm" variant="outline" onClick={() => setUploadTarget(release)}>{t('softwareAdmin.uploadPackage')}</Button>}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('softwareAdmin.file')}</TableHead>
                  <TableHead>{t('softwareAdmin.platform')}</TableHead>
                  <TableHead>{t('softwareAdmin.packageStatus')}</TableHead>
                  <TableHead className="text-right">{t('softwareAdmin.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {release.packages.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                      {t('softwareAdmin.noPackages')}
                    </TableCell>
                  </TableRow>
                ) : (
                  release.packages.map((pkg) => (
                    <TableRow key={pkg.id}>
                      <TableCell>
                        <div className="font-mono text-sm">{pkg.fileName}</div>
                        <div className="text-xs text-muted-foreground">
                          v{pkg.revisionNo} · {pkg.originalFullVersion} ·{' '}
                          {(pkg.byteSize / (1024 * 1024)).toFixed(1)} MB
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">
                        {pkg.targetOs}/{pkg.targetArch}
                        {pkg.targetDistro ? ` (${pkg.targetDistro})` : ''}
                      </TableCell>
                      <TableCell className="text-sm">{statusLabel(pkg.status)}</TableCell>
                      <TableCell className="space-x-2 text-right">
                        <SoftwareDeletionControl packageId={pkg.id} status={pkg.status} />
                        {!pendingMetadata && <Button size="sm" variant="outline" onClick={() => setUploadTarget(release)}>
                          {t('softwareAdmin.uploadPackage')}
                        </Button>}
                        {pkg.status === 'DRAFT' && !pkg.confirmedBy ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={setPackageStatus.isPending}
                            onClick={() => setConfirmTarget(pkg)}
                          >
                            {t('softwareAdmin.confirmPackage')}
                          </Button>
                        ) : null}
                        {pkg.status === 'DRAFT' && pkg.confirmedBy ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={setPackageStatus.isPending}
                            onClick={() =>
                              setPackageStatus.mutate(
                                { packageId: pkg.id, action: 'publish' },
                                { onSuccess: afterPackageChange },
                              )
                            }
                          >
                            {t('softwareAdmin.publish')}
                          </Button>
                        ) : null}
                        {pkg.status === 'PUBLISHED' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={setPackageStatus.isPending}
                            onClick={() =>
                              setPackageStatus.mutate(
                                { packageId: pkg.id, action: 'takedown' },
                                { onSuccess: afterPackageChange },
                              )
                            }
                          >
                            {t('softwareAdmin.takedown')}
                          </Button>
                        ) : null}
                        {pkg.status === 'TAKEN_DOWN' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={setPackageStatus.isPending}
                            onClick={() =>
                              setPackageStatus.mutate(
                                { packageId: pkg.id, action: 'restore' },
                                { onSuccess: afterPackageChange },
                              )
                            }
                          >
                            {t('softwareAdmin.restore')}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <SoftwareUpdateManager entry={entry} catalog={catalog}
              onUploadInstaller={(file, snapshot) => setUploadTarget({ id: release.id, file, snapshot })} />
          </div>
          )
        })
      )}

      <CreateReleaseDialog
        appId={props.appId}
        open={createReleaseOpen}
        onOpenChange={setCreateReleaseOpen}
        pending={createRelease.isPending}
        onCreate={(request) =>
          createRelease.mutate(request, { onSuccess: () => setCreateReleaseOpen(false) })
        }
      />

      {editRelease ? (
        <EditReleaseNotesDialog
          key={editRelease.id}
          release={editRelease}
          open
          pending={updateReleaseNotes.isPending}
          onOpenChange={(open) => { if (!open) setEditRelease(null) }}
          onSave={(releaseNotes) => updateReleaseNotes.mutate(
            { releaseId: editRelease.id, releaseNotes },
            { onSuccess: () => setEditRelease(null) },
          )}
        />
      ) : null}

      {uploadTarget ? (
        <UploadPackageDialog
          releaseId={uploadTarget.id}
          initialFile={uploadTarget.file}
          snapshot={uploadTarget.snapshot}
          applicationId={props.appId}
          onClose={() => setUploadTarget(null)}
          onUploaded={afterPackageChange}
        />
      ) : null}

      {confirmTarget ? (
        <ConfirmPackageDialog
          pkg={confirmTarget}
          displayVersion={catalog.find(entry => !entry.pendingMetadata && entry.snapshots.length &&
            entry.release.packages.some(pkg => pkg.id === confirmTarget.id))?.release.displayVersion}
          pending={setPackageStatus.isPending}
          onClose={() => setConfirmTarget(null)}
          onConfirmed={() => { setConfirmTarget(null); afterPackageChange() }}
        />
      ) : null}
    </Card>
  )
}

function CreateReleaseDialog(props: {
  appId: number
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  onCreate: (request: { appId: number; displayVersion: string; releaseNotes?: string }) => void
}) {
  const { t } = useTranslation()
  const [displayVersion, setDisplayVersion] = useState('')
  const [releaseNotes, setReleaseNotes] = useState('')

  const submit = () => {
    if (!displayVersion.trim()) return
    props.onCreate({
      appId: props.appId,
      displayVersion: displayVersion.trim(),
      releaseNotes: releaseNotes.trim() || undefined,
    })
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('softwareAdmin.createRelease')}</DialogTitle>
          <DialogDescription>{t('softwareAdmin.createReleaseDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="software-release-version">{t('softwareAdmin.displayVersion')}</Label>
            <Input
              id="software-release-version"
              value={displayVersion}
              onChange={(event) => setDisplayVersion(event.target.value)}
              placeholder="1.0.0"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="software-release-notes">{t('softwareAdmin.releaseNotes')}</Label>
            <Textarea
              id="software-release-notes"
              value={releaseNotes}
              onChange={(event) => setReleaseNotes(event.target.value)}
              rows={4}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} disabled={props.pending || !displayVersion.trim()}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EditReleaseNotesDialog(props: {
  release: SoftwareRelease
  open: boolean
  pending: boolean
  onOpenChange: (open: boolean) => void
  onSave: (releaseNotes: string) => void
}) {
  const { t } = useTranslation()
  const [releaseNotes, setReleaseNotes] = useState(props.release.releaseNotes ?? '')

  const submit = () => props.onSave(releaseNotes.trim())

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('softwareAdmin.editReleaseNotes')}</DialogTitle>
          <DialogDescription>{t('softwareAdmin.editReleaseNotesDescription', { version: props.release.displayVersion })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="software-release-notes-edit">{t('softwareAdmin.releaseNotes')}</Label>
          <Textarea
            id="software-release-notes-edit"
            value={releaseNotes}
            onChange={(event) => setReleaseNotes(event.target.value)}
            rows={8}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} disabled={props.pending}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function UploadPackageDialog(props: {
  releaseId?: number
  initialFile?: File
  snapshot?: UpdateRelease
  applicationId: number
  onClose: () => void
  onUploaded: () => void
}) {
  const { t } = useTranslation()
  const [file, setFile] = useState<File | null>(props.initialFile ?? null)
  const format = file?.name.toLowerCase().endsWith('.tar.gz') ? 'tar.gz' : file?.name.toLowerCase().endsWith('.tar.xz') ? 'tar.xz' : file?.name.split('.').pop()?.toLowerCase() ?? 'zip'
  const targetOs = props.snapshot?.targetOs ?? ''
  const targetArch = props.snapshot?.targetArch ?? ''
  const targetDistro = ''
  const originalFullVersion = props.snapshot?.machineVersion ?? ''
  const applicabilityNote = ''
  const [progress, setProgress] = useState<{ uploaded: number; total: number } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [transferAbort, setTransferAbort] = useState<AbortController | null>(null)
  const [detectedIcon, setDetectedIcon] = useState<File | null>(null)
  const [extractingIcon, setExtractingIcon] = useState(false)
  const extractionId = useRef(0)
  const resumeKey = `software-upload-${props.applicationId}-${props.releaseId ?? "new"}`
  const [resumeId, setResumeId] = useState<number | undefined>(() => {
    const value = Number(localStorage.getItem(resumeKey))
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  })

  const canSubmit = file != null && !busy && !extractingIcon

  const extractIcon = useCallback((next: File | null) => {
    setFile(next)
    setDetectedIcon(null)
    const id = ++extractionId.current
    if (!next || !/\.(exe|zip)$/i.test(next.name)) {
      setExtractingIcon(false)
      return
    }
    setExtractingIcon(true)
    void extractWindowsSoftwareIcon(next).then(icon => {
      if (id === extractionId.current) setDetectedIcon(icon)
    }).catch(() => {
      if (id === extractionId.current) setDetectedIcon(null)
    }).finally(() => {
      if (id === extractionId.current) setExtractingIcon(false)
    })
  }, [])

  useEffect(() => {
    if (props.initialFile) extractIcon(props.initialFile)
  }, [extractIcon, props.initialFile])

  const submit = async () => {
    if (!file) return
    const abort = new AbortController()
    setTransferAbort(abort)
    setBusy(true)
    setError('')
    setProgress({ uploaded: 0, total: file.size })
    try {
      await runChunkedUpload(
        {
          releaseId: props.releaseId,
          applicationId: props.applicationId,
          fileName: file.name,
          format,
          targetOs,
          targetArch,
          targetDistro: targetDistro.trim() || undefined,
          applicabilityNote: applicabilityNote.trim() || undefined,
          originalFullVersion: originalFullVersion.trim(),
          byteSize: file.size,
        },
        file,
        { resumeSessionId: resumeId, signal: abort.signal,
          onSession: (id) => { setResumeId(id); localStorage.setItem(resumeKey, String(id)) },
          onProgress: (uploaded, total) => setProgress({ uploaded, total }) },
      )
      localStorage.removeItem(resumeKey)
      setResumeId(undefined)
      if (detectedIcon) {
        try {
          await softwareApi.setIcon(props.applicationId, detectedIcon)
          toast.success(t('softwareAdmin.iconAutoSaved'))
        } catch {
          toast.error(t('softwareAdmin.iconAutoSaveFailed'))
        }
      }
      props.onUploaded()
      props.onClose()
    } catch (err) {
      setError(err instanceof Error ? t(err.message) : String(err))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const percent = progress && progress.total > 0
    ? Math.round((progress.uploaded / progress.total) * 100)
    : 0

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) props.onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('softwareAdmin.uploadPackage')}</DialogTitle>
          <DialogDescription>{t('softwareAdmin.uploadPackageDescription')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {resumeId ? <p className="text-sm text-muted-foreground">{t('softwareAdmin.resumeHint', { id: resumeId })}</p> : null}
          {props.initialFile ? <p className="break-all text-sm">{props.initialFile.name}</p> : <div className="space-y-2">
            <Label htmlFor="software-upload-file">{t('softwareAdmin.file')}</Label>
            <Input
              id="software-upload-file"
              type="file"
              accept=".exe,.msi,.zip,.dmg,.deb,.rpm,.gz,.xz"
              onChange={(event) => extractIcon(event.target.files?.[0] ?? null)}
            />
          </div>}
          {extractingIcon ? <p className="text-sm text-muted-foreground">{t('softwareAdmin.iconExtracting')}</p> : null}
          {detectedIcon ? <p className="text-sm text-muted-foreground">{t('softwareAdmin.iconAutoDetected')}</p> : null}
          {busy && progress ? (
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${percent}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">{percent}%</p>
            </div>
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { transferAbort?.abort(); props.onClose() }}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {t(resumeId ? 'softwareAdmin.resume' : 'softwareAdmin.upload')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ConfirmPackageDialog(props: {
  pkg: SoftwarePackage
  displayVersion?: string
  pending: boolean
  onClose: () => void
  onConfirmed: () => void
}) {
  const { t } = useTranslation()
  const preview = usePackageMetadataPreview(props.pkg.id)
  const confirm = useConfirmPackageMetadata()
  const [form, setForm] = useState<{ displayVersion: string; originalFullVersion: string; targetOs: string; targetArch: string; targetDistro: string; applicabilityNote: string } | null>(null)
  const [error, setError] = useState('')
  if (preview.data && !form) {
    const raw = preview.data
    const version = raw.ProductVersion || raw.Version || raw.FileVersion || ''
    const fullVersion = props.pkg.format.toUpperCase() === 'RPM' && raw.Version
      ? `${raw.Epoch && raw.Epoch !== '0' ? `${raw.Epoch}:` : ''}${raw.Version}${raw.Release ? `-${raw.Release}` : ''}` : version
    const architecture = (raw.Architecture || raw.Arch || '').toUpperCase()
    const arch = ({ AMD64: 'X86_64', AARCH64: 'ARM64', ALL: 'NOARCH', I386: 'X86', I686: 'X86' } as Record<string, string>)[architecture] || architecture
    setForm({ displayVersion: props.displayVersion ?? version,
      originalFullVersion: fullVersion || (props.pkg.originalFullVersion.startsWith('__pending_metadata__') ? '' : props.pkg.originalFullVersion),
      targetOs: ['MSI', 'EXE'].includes(props.pkg.format.toUpperCase()) ? 'WINDOWS' : ['DEB', 'RPM'].includes(props.pkg.format.toUpperCase()) ? 'LINUX' : props.pkg.targetOs === 'UNKNOWN' ? '' : props.pkg.targetOs,
      targetArch: TARGET_ARCHES.includes(arch) ? arch : props.pkg.targetArch === 'UNKNOWN' ? '' : props.pkg.targetArch,
      targetDistro: props.pkg.targetDistro ?? '', applicabilityNote: props.pkg.applicabilityNote ?? '' })
  }
  const submit = () => {
    if (!form) return
    confirm.mutate({ packageId: props.pkg.id, metadata: form }, { onSuccess: props.onConfirmed,
      onError: (err) => setError(err instanceof Error ? err.message : String(err)) })
  }
  return <Dialog open onOpenChange={(open) => { if (!open) props.onClose() }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t('softwareAdmin.confirmPackage')}</DialogTitle>
        <DialogDescription>{t('softwareAdmin.confirmPackageDescription', { file: props.pkg.fileName })}</DialogDescription></DialogHeader>
      {preview.isError ? <p role="alert">{t('apiError.serverError')}</p> : !form ? <p>{t('common.loading')}</p> : <div className="space-y-3">
        {(['displayVersion', 'originalFullVersion', 'targetDistro', 'applicabilityNote'] as const).map(key => <div key={key}>
          <Label htmlFor={`metadata-${key}`}>{t(`softwareAdmin.${key}`)}</Label>
          <Input id={`metadata-${key}`} value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} />
        </div>)}
        {(['targetOs', 'targetArch'] as const).map(key => <div key={key}>
          <Label htmlFor={`metadata-${key}`}>{t(`softwareAdmin.${key}`)}</Label>
          <select id={`metadata-${key}`} className="h-10 w-full rounded-md border bg-background px-3" value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })}>
            <option value="">{t('softwareAdmin.selectTarget')}</option>
            {(key === 'targetOs' ? TARGET_OSES : TARGET_ARCHES).map(value => <option key={value}>{value}</option>)}
          </select>
        </div>)}
        <details><summary>{t('softwareAdmin.rawVersionFields')}</summary><pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(preview.data, null, 2)}</pre></details>
      </div>}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <DialogFooter><Button variant="outline" onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button onClick={submit} disabled={confirm.isPending || !form || !form.displayVersion.trim() || !form.originalFullVersion.trim() || !form.targetOs || !form.targetArch || !form.applicabilityNote.trim()}>{t('softwareAdmin.confirmPackage')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

export default AdminSoftwarePage
