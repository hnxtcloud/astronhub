// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import i18n from '@/i18n/config'
import { PluginNpmReleasePanel } from './plugin-npm-publication'
import { PluginRecoveryPanel } from './plugin-recovery'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderRecovery(states: Record<string, string>, canReview = true, withdrawal?: string) {
  const writes: string[] = []
  const channels = Object.entries(states).map(([channel, state]) => ({
    channel, state, planRevision: 0, plans: [], attempts: [],
    sourceDisabled: Boolean(withdrawal),
    operations: withdrawal ? [{ id: 31, action: 'WITHDRAW_CURRENT', state: withdrawal }] : [],
  }))
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === 'POST') {
      writes.push(url)
      for (const channel of channels) {
        channel.state = 'SUCCEEDED'
        channel.operations = []
      }
    }
    const data = url.endsWith('/publication-recovery') ? channels : []
    return Response.json({ code: 0, data, msg: 'ok' })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(<QueryClientProvider client={client}>
    <PluginRecoveryPanel releaseId={7} canReview={canReview} approved />
  </QueryClientProvider>)
  return writes
}

it.each([
  [{ GIT: 'RUNNING' }, true],
  [{ NPM: 'QUEUED', GIT: 'FAILED' }, true],
  [{ NPM: 'UNKNOWN', GIT: 'RUNNING' }, true],
  [{ HOSTED: 'SUCCEEDED' }, true],
  [{ GIT: 'FAILED' }, false],
  [{ NPM: 'UNKNOWN' }, false],
] as const)('does not offer execution for %j when reviewer=%s', async (states, reviewer) => {
  await i18n.changeLanguage('en')
  const writes = renderRecovery(states, reviewer)
  await screen.findAllByText(/Revision 0/)
  expect(screen.queryByRole('button', { name: /retry|reconcile|check .* and retry/i })).toBeNull()
  expect(writes).toEqual([])
})

it.each([
  [{ GIT: 'UNKNOWN' }, 'Reconcile publication', 'publish-channels'],
  [{ NPM: 'FAILED' }, 'Retry failed channels', 'publish-channels'],
  [{ HOSTED: 'FAILED', GIT: 'QUEUED' }, 'Retry hosted publication', 'publish-hosted'],
  [{ GIT: 'UNKNOWN', NPM: 'FAILED' }, 'Check GIT and retry NPM', 'publish-channels'],
] as const)('offers one action for %j and refreshes the result', async (states, label, endpoint) => {
  await i18n.changeLanguage('en')
  const writes = renderRecovery(states)
  const action = await screen.findByRole('button', { name: label })
  expect(screen.getAllByRole('button', { name: /retry|reconcile/i })).toHaveLength(1)
  fireEvent.click(action)
  await waitFor(() => expect(screen.queryByRole('button', { name: label })).toBeNull())
  expect(writes).toEqual([`/api/v1/plugin-management/releases/7/${endpoint}`])
})

it.each([
  ['QUEUED', null],
  ['RUNNING', null],
  ['UNKNOWN', 'Reconcile withdrawal'],
  ['FAILED', 'Retry withdrawal'],
] as const)('offers the correct withdrawal action for %s', async (state, label) => {
  await i18n.changeLanguage('en')
  const writes = renderRecovery({ GIT: 'SUCCEEDED' }, true, state)
  await screen.findByText(/#31/)
  if (label) {
    fireEvent.click(screen.getByRole('button', { name: label }))
    await waitFor(() => expect(writes).toEqual(['/api/v1/plugin-management/releases/7/channel-governance/31/retry']))
  } else {
    expect(screen.queryByRole('button', { name: /retry|reconcile/i })).toBeNull()
  }
})

it('shows one set of channel receipts and the npm error alongside Pi prerequisites in management', async () => {
  await i18n.changeLanguage('en')
  const channels = [
    { channel: 'HOSTED', state: 'SUCCEEDED', receipt: 'hosted-proof' },
    { channel: 'GIT', state: 'SUCCEEDED', receipt: 'git-proof' },
    { channel: 'NPM', state: 'UNKNOWN', receipt: 'npm-proof', lastError: 'NPM_TIMEOUT' },
  ]
  const fetch = vi.fn(async () => Response.json({ code: 0, data: channels, msg: 'ok' }))
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}>
    <PluginNpmReleasePanel releaseId={7} canManage draft={false} />
    <PluginRecoveryPanel releaseId={7} canReview approved />
  </QueryClientProvider>)
  await screen.findByText('NPM_TIMEOUT')
  for (const channel of channels) expect(screen.getByText(channel.receipt)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Reconcile publication' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /retry/i })).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/publication-recovery$/), expect.anything())
  client.clear()
})

it('previews retained npm packages before an explicit source-disable action', async () => {
  await i18n.changeLanguage('en')
  const writes: { url: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const data =
        init?.method === 'POST'
          ? (writes.push({ url, body: JSON.parse(String(init.body)) }),
            url.endsWith('/preview')
              ? {
                  channel: 'NPM',
                  action: 'WITHDRAW_CURRENT',
                  expectedRevision: 2,
                  effect: 'REMOTE_PACKAGE_RETAINED',
                  digest: 'withdraw-digest',
                }
              : [])
          : [
              {
                id: 8,
                channel: 'NPM',
                state: 'SUCCEEDED',
                originalSnapshot: 'original-registry',
                effectiveSnapshot: 'original-registry',
                planRevision: 2,
                sourceDisabled: false,
                receipt: 'retained-success',
                plans: [],
                attempts: [],
                operations: [],
              },
            ]
      return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <PluginRecoveryPanel releaseId={7} canReview approved />
    </QueryClientProvider>
  )
  await screen.findByText('retained-success')
  fireEvent.click(screen.getByText('Withdraw native installation source'))
  fireEvent.change(screen.getByLabelText('Reason for withdrawal'), {
    target: { value: 'Disable local advertisement' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview withdrawal' }))
  await screen.findByRole('button', { name: 'Confirm withdrawal' })
  expect(writes).toHaveLength(1)
  expect(
    screen.getAllByText(/The package remains in the registry/).length
  ).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm withdrawal' }))
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1].body).toEqual({
    channel: 'NPM',
    action: 'WITHDRAW_CURRENT',
    expectedRevision: 2,
    reason: 'Disable local advertisement',
    previewDigest: 'withdraw-digest',
  })
  client.clear()
})
it('requires preview and reason when replacing a blocked target and retains successful receipt history', async () => {
  await i18n.changeLanguage('en')
  const writes: { url: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      let data: unknown
      if (init?.method === 'POST') {
        writes.push({ url, body: JSON.parse(String(init.body)) })
        data = url.endsWith('/preview')
          ? {
              channel: 'GIT',
              expectedRevision: 0,
              snapshot: '{"target":"internal/new"}',
              digest: 'candidate-digest',
            }
          : []
      } else if (url.includes('/git/settings'))
        data = {
          targets: [
            {
              id: 9,
              namespace: 'team',
              remote: 'https://git.internal/new',
              branch: 'main',
              credentialAvailable: true,
            },
          ],
        }
      else if (url.includes('/npm/registries')) data = []
      else
        data = [
          {
            id: 1,
            channel: 'GIT',
            state: 'BLOCKED',
            originalSnapshot: 'MISSING_CONFIGURATION',
            effectiveSnapshot: 'MISSING_CONFIGURATION',
            planRevision: 0,
            sourceDisabled: false,
            plans: [],
            attempts: [],
            operations: [],
          },
          {
            id: 2,
            channel: 'NPM',
            state: 'SUCCEEDED',
            originalSnapshot: 'old-registry',
            effectiveSnapshot: 'old-registry',
            planRevision: 0,
            sourceDisabled: false,
            receipt: 'retained-npm-proof',
            plans: [],
            attempts: [],
            operations: [],
          },
        ]
      return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <PluginRecoveryPanel releaseId={7} canReview approved />
    </QueryClientProvider>
  )
  await screen.findByText('retained-npm-proof')
  await screen.findByRole('option', { name: /git.internal\/new/ })
  fireEvent.change(screen.getByLabelText('Replacement target'), {
    target: { value: '9' },
  })
  fireEvent.change(screen.getByLabelText('Reason for recovery'), {
    target: { value: 'Repair blocked Git target' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview replacement' }))
  await screen.findByText('{"target":"internal/new"}')
  expect(writes).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm replacement' }))
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1].body).toEqual({
    channel: 'GIT',
    targetRevisionId: 9,
    expectedRevision: 0,
    reason: 'Repair blocked Git target',
    previewDigest: 'candidate-digest',
  })
  client.clear()
})
