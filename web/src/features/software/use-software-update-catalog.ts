import { useQueries } from '@tanstack/react-query'
import { softwareUpdates } from '@/api/software-updates'
import type { SoftwareRelease } from '@/api/types'

export const updateKey = ['software', 'updates'] as const

// Draft identity spans all display versions of the application, including legacy pending uploads.
export function useSoftwareUpdateCatalog<T extends Pick<SoftwareRelease, 'id' | 'displayVersion' | 'packages'>>(releases: T[]) {
  const queries = useQueries({
    queries: releases.map(release => ({
      queryKey: [...updateKey, release.id],
      queryFn: () => softwareUpdates.list(release.id),
    })),
  })
  return releases.map((release, index) => ({
    release,
    pendingMetadata: release.displayVersion.startsWith('__pending_metadata__'),
    snapshots: queries[index].data ?? [],
    error: queries[index].error,
  })).filter(({ release, pendingMetadata, snapshots, error }) =>
    !pendingMetadata || release.packages.length > 0 || snapshots.length > 0 || error)
}

export type UpdateCatalog = ReturnType<typeof useSoftwareUpdateCatalog>
