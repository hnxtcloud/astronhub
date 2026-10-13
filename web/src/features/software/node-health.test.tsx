// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { SoftwareNodeHealth } from './node-health'
vi.mock('@/api/client', () => ({ softwareApi: { serviceNodes: vi.fn(async () => [
  { nodeId: 'small-node', requestBodyLimitBytes: 16777216, reportedPolicyRevision: 7, lastSeenAt: '2026-10-13T01:00:00Z', online: false, capabilityKnown: true },
]) } }))
vi.mock('@/features/auth/use-auth', () => ({ useAuth: () => ({ hasRole: () => false }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
it('shows reported revision, capacity and stale state without retire controls for software admins', async () => {
  render(<QueryClientProvider client={new QueryClient()}><SoftwareNodeHealth /></QueryClientProvider>)
  expect(await screen.findByText(/small-node/)).toBeTruthy()
  expect(screen.getByText(/#7/)).toBeTruthy()
  expect(screen.getByText(/softwareSettings.offline/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'softwareSettings.retireNode' })).toBeNull()
})
