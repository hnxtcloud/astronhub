// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/i18n/config'
import { McpManagementPage } from './mcp-servers'

vi.mock('@/features/auth/use-auth', () => ({ useAuth: () => ({ hasRole: () => false }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const profile = { profileKey: 'package-1', displayName: 'DBX', transportType: 'STDIO',
  commandTemplate: 'npx', arguments: ['-y', '@dbx-app/mcp-server@0.4.142'], variables: [] }
const revision = { id: 23, revisionNumber: 1, status: 'PENDING_REVIEW', sourceKind: 'SERVER_JSON', profiles: [profile], reviews: [] }
const pending = { id: 12, displayName: 'DBX', slug: 'dbx', namespace: 'team', status: 'ACTIVE', visibility: 'PRIVATE',
  hidden: false, canReview: true, canGovern: true, canManage: true, pendingReview: true, revisions: [revision] }
const published = { ...pending, pendingReview: false, latestRevisionId: 23, revisions: [{ ...revision, status: 'PUBLISHED' }] }

async function openEntry(initial: typeof pending, afterCommand: typeof pending = initial, failSave = false) {
  await i18n.changeLanguage('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const commands: { path: string; body: unknown }[] = []
  const keys = [['capability-catalog', 'owner', 'MCP'], ['mcp-server-detail', 'team', 'dbx'], ['publications', 'content', 'MCP']]
  for (const key of keys) client.setQueryData(key, {})
  let entry = initial
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (init?.method === 'PUT') {
      commands.push({ path, body: JSON.parse(String(init.body)) })
      if (failSave) return Response.json({ code: 400, msg: 'Save failed' }, { status: 400 })
    }
    if (init?.method === 'POST') {
      commands.push({ path, body: JSON.parse(String(init.body)) })
      entry = afterCommand
    }
    const data = path.endsWith('/entries') ? { items: [entry], total: 1 }
      : path.includes('/mcp-management/') ? entry : []
    return Response.json({ code: 0, data, msg: 'ok' })
  }))
  render(<QueryClientProvider client={client}><McpManagementPage /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: /DBX/ }))
  await screen.findByRole('heading', { name: 'DBX' })
  return { commands, invalidated: () => keys.every(key => client.getQueryState(key)?.isInvalidated) }
}

it('explains the missing listing and updates all catalog views on approval', async () => {
  const { commands, invalidated } = await openEntry(pending, published)
  expect(screen.getByText(/first revision will appear/)).toBeTruthy()
  expect(screen.queryByText('Unhide')).toBeNull()
  expect(screen.getByText('npx -y @dbx-app/mcp-server@0.4.142')).toBeTruthy()
  const approve = screen.getByRole('button', { name: 'Approve' })
  expect(approve.closest('details')?.open).toBe(true)
  fireEvent.click(approve)
  expect((await screen.findByRole('link', { name: 'View r1 in the catalog' })).getAttribute('href')).toBe('/mcp-servers/team/dbx')
  expect(commands.map(c => c.path)).toEqual(['/api/v1/mcp-management/revisions/23/approve'])
  expect(invalidated()).toBe(true)
})

it('unhides without publishing or expanding visibility', async () => {
  const { commands } = await openEntry({ ...pending, hidden: true, canReview: false }, { ...pending, canReview: false })
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Ready' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply governance action' }))
  expect(await screen.findByText(/first revision will appear/)).toBeTruthy()
  expect(commands).toEqual([{ path: '/api/v1/mcp-management/entries/12/governance', body: { action: 'SHOW', reason: 'Ready' } }])
  expect(screen.queryByRole('link', { name: /View r1/ })).toBeNull()
})

it('links an approved revision immediately after unhiding and retains its private scope', async () => {
  const { invalidated } = await openEntry({ ...published, hidden: true }, published)
  expect(screen.queryByRole('link', { name: /View r1/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Ready' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply governance action' }))
  expect(await screen.findByRole('link', { name: 'View r1 in the catalog' })).toBeTruthy()
  expect(invalidated()).toBe(true)
  const summary = screen.getByText('Visibility and catalog settings')
  fireEvent.click(summary)
  const settings = within(summary.closest('details')!)
  expect(settings.getByRole('option', { selected: true, name: 'Private' })).toBeTruthy()
})

it('keeps the published revision linked during a new review and only rejects on rejection', async () => {
  const next = { ...revision, id: 24, revisionNumber: 2 }
  const { commands } = await openEntry({ ...published, pendingReview: true, revisions: [next, ...published.revisions] }, published)
  expect(screen.getByRole('link', { name: 'View r1 in the catalog' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Review notes'), { target: { value: 'Incorrect dependency' } })
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull())
  expect(commands.map(c => c.path)).toEqual(['/api/v1/mcp-management/revisions/24/reject'])
})

it('shows local package details instead of editing the generated profile', async () => {
  const localPackage = { entrypoint: 'bin/dbx.js', supportedPlatforms: ['win32-x64'],
    files: [{ fileName: 'dbx.tar', sha256: 'a'.repeat(64) }] }
  const draft = { ...revision, sourceKind: 'LOCAL_PACKAGE', status: 'DRAFT', localPackage }
  await openEntry({ ...pending, pendingReview: false, revisions: [draft] })
  expect(screen.getByText('bin/dbx.js')).toBeTruthy()
  expect(screen.getByText('dbx.tar')).toBeTruthy()
  expect(screen.getByText(/win32-x64/)).toBeTruthy()
  expect(screen.getByText('SHA-256 ' + 'a'.repeat(64))).toBeTruthy()
  expect(screen.queryByText('Save draft')).toBeNull()
  expect(screen.getByRole('button', { name: 'Submit for review' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Delete draft' })).toBeTruthy()
})

it('retains the visible MCP draft when saving fails and does not send it for review', async () => {
  const draft = { ...revision, status: 'DRAFT', description: 'Keep me' }
  const initial = { ...pending, pendingReview: false, revisions: [draft] }
  const { commands } = await openEntry(initial, initial, true)
  const input = screen.getByLabelText('Command')
  fireEvent.change(input, { target: { value: 'node' } })
  fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Save failed')
  expect(commands).toHaveLength(1)
  expect(commands[0]).toMatchObject({ path: '/api/v1/mcp-management/revisions/23',
    body: { description: 'Keep me', profiles: [{ commandTemplate: 'node' }] } })
  expect(input).toMatchObject({ value: 'node', disabled: false })
})
