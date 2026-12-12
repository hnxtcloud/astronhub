// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { McpServerDetailPage } from './mcp-server-detail'

const copy = vi.hoisted(() => vi.fn())
vi.mock('@/shared/lib/clipboard', () => ({ copyToClipboard: copy }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ namespace: 'team', slug: 'docs' }) }))
vi.mock('@/api/client', () => ({ ApiError: class ApiError extends Error {} }))
vi.mock('@/features/mcp/mcp-api', () => ({
  useMcpServerDetail: () => ({
    data: {
      entry: { coordinate: 'mcp:@team/docs', displayName: 'Docs' },
      configuration: {
        revision: 1,
        profiles: ['alpha', 'beta'].map(profileKey => ({
          profileKey, displayName: profileKey, transportType: 'STREAMABLE_HTTP',
          endpointTemplate: 'https://example.test/' + profileKey,
          configurationAvailable: true,
        })),
      },
    },
  }),
}))

afterEach(cleanup)

it('copies only the selected profile and clears feedback when the profile changes', async () => {
  const view = render(<McpServerDetailPage />)
  fireEvent.click(view.getByRole('button', { name: 'mcpDetail.copy' }))
  await waitFor(() => expect(view.getByRole('status').textContent).toBe('mcpDetail.copied'))
  expect(JSON.parse(copy.mock.calls[0][0]).mcpServers.docs.url).toBe('https://example.test/alpha')
  const beta = view.getByRole('button', { name: /beta/ })
  fireEvent.click(beta)
  expect(beta.getAttribute('aria-pressed')).toBe('true')
  expect(view.getByRole('status').textContent).toBe('')
  copy.mockRejectedValueOnce(new Error('Clipboard unavailable'))
  fireEvent.click(view.getByRole('button', { name: 'mcpDetail.copy' }))
  expect((await view.findByRole('alert')).textContent).toBe('mcpDetail.copyError')
  expect(JSON.parse(copy.mock.calls[1][0]).mcpServers.docs.url).toBe('https://example.test/beta')
})
