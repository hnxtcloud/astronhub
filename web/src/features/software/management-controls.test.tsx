// @vitest-environment jsdom
import { render, fireEvent, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SoftwareDeletionControl, SoftwareInspectorHealth } from './management-controls'
const api = vi.hoisted(() => ({ deletePackage: vi.fn(), packageDeletionStatus: vi.fn(), inspectorHealth: vi.fn(), retireInspector: vi.fn() }))
const auth = vi.hoisted(() => ({ hasRole: vi.fn(() => true) }))
vi.mock('@/api/client', () => ({ softwareApi: api }))
vi.mock('@/features/auth/use-auth', () => ({ useAuth: () => auth }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => { cleanup(); vi.clearAllMocks() })
function client() { return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }) }
describe('software operational controls', () => {
  it('keeps deletion pending until physical cleanup completes', async () => {
    auth.hasRole.mockReturnValue(true)
    api.deletePackage.mockResolvedValue({ status: 'PENDING' })
    api.packageDeletionStatus.mockResolvedValue({ status: 'PENDING', lastError: 'Storage unavailable' })
    const query = client()
    const view = render(<QueryClientProvider client={query}><SoftwareDeletionControl packageId={7} status="TAKEN_DOWN" /></QueryClientProvider>)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.deletePackage' }))
    fireEvent.change(view.getByLabelText('softwareAdmin.deleteReason'), { target: { value: 'Obsolete' } })
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.deletePackage' }))
    expect(await view.findByText('softwareAdmin.deletePending')).toBeTruthy()
    expect(await view.findByText('Storage unavailable')).toBeTruthy()
    expect(view.queryByText('softwareAdmin.deleteComplete')).toBeNull()
    expect(api.deletePackage).toHaveBeenCalledWith(7, 'Obsolete')
    query.clear()
  })
  it('does not expose permanent deletion to software administrators', () => {
    auth.hasRole.mockReturnValue(false)
    const query = client()
    const view = render(<QueryClientProvider client={query}><SoftwareDeletionControl packageId={7} status="TAKEN_DOWN" /></QueryClientProvider>)
    expect(view.queryByRole('button')).toBeNull()
    expect(api.packageDeletionStatus).not.toHaveBeenCalled()
    query.clear()
  })
  it('allows permanent deletion of a published package', async () => {
    auth.hasRole.mockReturnValue(true)
    api.deletePackage.mockResolvedValue({ status: 'PENDING' })
    api.packageDeletionStatus.mockResolvedValue({ status: 'PENDING' })
    const query = client()
    const view = render(<QueryClientProvider client={query}><SoftwareDeletionControl packageId={8} status="PUBLISHED" /></QueryClientProvider>)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.deletePackage' }))
    fireEvent.change(view.getByLabelText('softwareAdmin.deleteReason'), { target: { value: 'Replace installer' } })
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.deletePackage' }))
    expect(await view.findByText('softwareAdmin.deletePending')).toBeTruthy()
    expect(api.deletePackage).toHaveBeenCalledWith(8, 'Replace installer')
    query.clear()
  })
  it('shows offline inspection service instead of perpetual progress', async () => {
    api.inspectorHealth.mockResolvedValue({ activePolicyRevision: 2, pendingTasks: 3, workers: [] })
    const query = client()
    const view = render(<QueryClientProvider client={query}><SoftwareInspectorHealth /></QueryClientProvider>)
    expect(await view.findByText('softwareSettings.workerOffline')).toBeTruthy()
    query.clear()
  })
})
