import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { softwareApi } from '@/api/client'
import { sha256Hex } from '@/shared/lib/sha256'
import type {
  SoftwareAppAdminSummary,
  SoftwareAppUpdate,
  SoftwareInspectionSummary,
  SoftwarePolicyConfigDto,
  SoftwarePackageMetadata,
  SoftwareUploadSessionCreateRequest,
} from '@/api/types'

/**
 * Server-state hooks for the software center: portal catalog, admin catalog
 * and chunked uploads, inspection console, and dynamic policy settings.
 * Mutations invalidate the narrowest matching query family.
 */

const SOFTWARE_KEY = ['software'] as const

// ---- portal ----

export function useSoftwareCategories() {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'categories'],
    queryFn: () => softwareApi.listCategories(),
    staleTime: 5 * 60 * 1000,
  })
}

export function usePublishedApps(params: {
  keyword?: string
  categoryCode?: string
  targetOs?: string
  targetArch?: string
  page: number
  size?: number
}) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'catalog', params],
    queryFn: () => softwareApi.listPublishedApps(params),
    placeholderData: keepPreviousData,
  })
}

export function useAppDetail(slug: string, userId: string | null, authLoading: boolean) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'app', slug, userId],
    queryFn: () => softwareApi.getAppDetail(slug),
    enabled: !authLoading,
    meta: { skipGlobalErrorHandler: true },
  })
}

export function useCreateDownloadSession() {
  return useMutation({
    mutationFn: (packageId: number) => softwareApi.createDownloadSession(packageId),
  })
}

// ---- admin catalog ----

export function useAdminSoftwareApps(params: {
  appId?: number
  keyword?: string
  status?: string
  page: number
  size?: number
}) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'admin', 'apps', params],
    queryFn: () => softwareApi.listAdminApps(params),
  })
}

export function useCreateSoftwareApp() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (request: { slug: string; name: string; description?: string; categoryCode?: string }) =>
      softwareApi.createApp(request),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'apps'] })
    },
  })
}

function useInvalidateSoftwareProfile() {
  const cache = useQueryClient()
  return (slug: string) => Promise.all([
    cache.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'apps'] }),
    cache.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'app', slug] }),
    cache.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'catalog'] }),
    cache.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'publication-targets'] }),
    cache.invalidateQueries({ queryKey: ['publications', 'content'] }),
    cache.invalidateQueries({ queryKey: ['capability-catalog'] }),
  ])
}

export function useDeleteSoftwareApp() {
  const invalidate = useInvalidateSoftwareProfile()
  return useMutation({
    mutationFn: ({ id, slug }: Pick<SoftwareAppAdminSummary, 'id' | 'slug'>) =>
      softwareApi.deleteSoftwareApp(id, slug),
    onSuccess: (_, app) => invalidate(app.slug),
  })
}

export function useUpdateSoftwareApp() {
  const invalidate = useInvalidateSoftwareProfile()
  return useMutation({
    mutationFn: ({ appId, request }: { appId: number; request: SoftwareAppUpdate }) =>
      softwareApi.updateApp(appId, request),
    onSuccess: app => invalidate(app.slug),
  })
}

export function useSetSoftwareAppStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ appId, action }: { appId: number; action: 'publish' | 'takedown' | 'restore' }) =>
      softwareApi.setAppStatus(appId, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'apps'] })
    },
  })
}

export function useSetSoftwareIcon(appId: number) {
  const invalidate = useInvalidateSoftwareProfile()
  return useMutation({
    mutationFn: (file: File | null) => softwareApi.setIcon(appId, file),
    onSuccess: app => invalidate(app.slug),
  })
}

export function useSetSoftwareCliCommand() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ appId, cliCommand }: { appId: number; cliCommand: string | null }) =>
      softwareApi.setCliCommand(appId, cliCommand),
    onSuccess: async (app) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'apps'] }),
        queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'app', app.slug] }),
      ])
    },
  })
}

export function useSetSoftwareGuestAccess() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ appId, enabled }: { appId: number; enabled: boolean }) =>
      softwareApi.setGuestAccess(appId, enabled),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'apps'] }),
        queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'app'] }),
        queryClient.invalidateQueries({ queryKey: ['capability-catalog'] }),
      ])
    },
  })
}

export function useSoftwareReleases(appId: number | undefined) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'admin', 'releases', appId],
    queryFn: () => softwareApi.listReleases(appId ?? 0),
    enabled: appId != null,
  })
}

export function useCreateSoftwareRelease() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ appId, displayVersion, releaseNotes }: {
      appId: number
      displayVersion: string
      releaseNotes?: string
    }) => softwareApi.createRelease(appId, { displayVersion, releaseNotes }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'releases'] })
    },
  })
}

export function useUpdateSoftwareReleaseNotes() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ releaseId, releaseNotes }: { releaseId: number; releaseNotes: string }) =>
      softwareApi.updateRelease(releaseId, { releaseNotes }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin', 'releases'] })
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'app'] })
    },
  })
}

export function useSetPackageStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ packageId, action }: {
      packageId: number
      action: 'confirm' | 'publish' | 'takedown' | 'restore'
      rawVersionFields?: Record<string, unknown>
    }) => softwareApi.setPackageStatus(packageId, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin'] })
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'inspections'] })
    },
  })
}

// ---- chunked upload ----

export interface ChunkedUploadCallbacks {
  resumeSessionId?: number
  signal?: AbortSignal
  onSession?: (sessionId: number) => void
  onProgress?: (uploadedBytes: number, totalBytes: number) => void
}

/**
 * Runs the three-phase chunked transfer for one file: session, sequential
 * chunk PUTs with per-chunk digests, completion. Interrupted transfers can
 * resume with an open session or start over after the session is reclaimed.
 */
export async function runChunkedUpload(
  request: SoftwareUploadSessionCreateRequest,
  file: File,
  callbacks?: ChunkedUploadCallbacks,
): Promise<{ packageRevisionId: number | null; sha256: string }> {
  const previous = callbacks?.resumeSessionId != null
    ? await softwareApi.uploadProgress(callbacks.resumeSessionId) : null
  const resumed = previous?.status === 'EXPIRED' || previous?.status === 'CANCELLED' ? null : previous
  callbacks?.signal?.throwIfAborted()
  const session = resumed
    ? { id: resumed.sessionId, totalChunks: resumed.totalChunks, chunkSizeBytes: resumed.chunkSizeBytes }
    : await softwareApi.createUploadSession(request)
  callbacks?.onSession?.(session.id)
  const uploaded = new Set<number>()
  // Re-read and hash every acknowledged slice before sending new bytes. Filename,
  // timestamps and size alone cannot establish that the user selected the same file.
  for (const chunk of resumed?.chunks ?? []) {
    const start = ((chunk.chunkNo ?? 0) - 1) * session.chunkSizeBytes
    const bytes = await file.slice(start, start + (chunk.byteSize ?? 0)).arrayBuffer()
    if (chunk.chunkNo == null || bytes.byteLength !== chunk.byteSize || await sha256Hex(bytes) !== chunk.sha256) {
      throw new Error('softwareAdmin.resumeMismatch')
    }
    uploaded.add(chunk.chunkNo)
  }
  for (let chunkNo = 1; chunkNo <= session.totalChunks; chunkNo++) {
    callbacks?.signal?.throwIfAborted()
    const start = (chunkNo - 1) * session.chunkSizeBytes
    const end = Math.min(start + session.chunkSizeBytes, file.size)
    if (!uploaded.has(chunkNo)) {
      const bytes = await file.slice(start, end).arrayBuffer()
      await softwareApi.putChunk(session.id, chunkNo, bytes, await sha256Hex(bytes))
    }
    callbacks?.onProgress?.(end, file.size)
  }
  const completion = await softwareApi.completeUpload(session.id)
  return { packageRevisionId: completion.packageRevisionId, sha256: completion.sha256 }
}

// ---- inspections ----

export function useSoftwareInspections(params: { status?: string; page: number; size?: number }) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'inspections', params],
    queryFn: () => softwareApi.listInspections(params),
    placeholderData: keepPreviousData,
  })
}

export function useSoftwareInspectionDetail(taskId: number | undefined) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'inspections', 'detail', taskId],
    queryFn: () => softwareApi.inspectionDetail(taskId ?? 0),
    enabled: taskId != null,
  })
}

function useInvalidateInspections() {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'inspections'] })
    queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'admin'] })
  }
}

export function useRetryInspection() {
  const invalidate = useInvalidateInspections()
  return useMutation({
    mutationFn: (taskId: number) => softwareApi.retryInspection(taskId),
    onSuccess: invalidate,
  })
}

export function useConfirmInspectionMetadata() {
  const invalidate = useInvalidateInspections()
  return useMutation({
    mutationFn: ({ taskId, rawVersionFields }: {
      taskId: number
      rawVersionFields: Record<string, string>
    }) => softwareApi.confirmInspectionMetadata(taskId, rawVersionFields),
    onSuccess: invalidate,
  })
}

// ---- dynamic policy settings ----

export function useSoftwareSettings() {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'settings'],
    queryFn: () => softwareApi.getSettings(),
  })
}

export function useUpdateSoftwareSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (request: { expectedRevision: number; changeReason: string; config: SoftwarePolicyConfigDto }) =>
      softwareApi.updateSettings(request),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'settings'] })
    },
  })
}

export function useValidateSoftwareSettings() {
  return useMutation({
    mutationFn: (config: SoftwarePolicyConfigDto) => softwareApi.validateSettings(config),
  })
}

export function useSoftwareSettingsHistory(enabled = true) {
  return useQuery({
    queryKey: [...SOFTWARE_KEY, 'settings', 'history'],
    queryFn: () => softwareApi.settingsHistory(),
    enabled,
  })
}

export function useRollbackSoftwareSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ fromRevision, expectedRevision, changeReason }: { fromRevision: number; expectedRevision: number; changeReason: string }) =>
      softwareApi.rollbackSettings(fromRevision, changeReason, expectedRevision),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...SOFTWARE_KEY, 'settings'] })
    },
  })
}

export type { SoftwareAppAdminSummary, SoftwareInspectionSummary }

export function usePackageMetadataPreview(packageId: number) {
  return useQuery({ queryKey: [...SOFTWARE_KEY, 'metadata', packageId], queryFn: () => softwareApi.metadataPreview(packageId) })
}
export function useConfirmPackageMetadata() {
  const invalidate = useInvalidateInspections()
  return useMutation({ mutationFn: ({ packageId, metadata }: { packageId: number; metadata: SoftwarePackageMetadata }) => softwareApi.confirmPackageMetadata(packageId, metadata), onSuccess: invalidate })
}
