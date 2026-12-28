// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '@/i18n/config'
import { PluginManagementPage } from './plugins'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each([
  { draft: false, available: ['GIT', 'NPM'], selected: [], action: 'approve' },
  { draft: false, available: ['GIT', 'NPM'], selected: ['NPM'], action: 'approve' },
  { draft: true, available: ['GIT', 'NPM'], selected: ['GIT', 'NPM'], action: 'direct-publish' },
  { draft: false, available: [], selected: [], action: 'approve' },
  { draft: false, available: ['GIT'], selected: ['GIT'], action: 'reject' },
])('sends only the chosen channels for $action with $selected from $available', async ({ draft, available, selected, action }) => {
  await i18n.changeLanguage('en')
  const writes: unknown[] = []
  const project = {
    id: 10, namespace: 'global', slug: 'sample', displayName: 'Sample',
    visibility: available.length ? 'PUBLIC' : 'PRIVATE', canReview: true,
    releases: [{
      id: 11, version: '1.2.0', status: draft ? 'DRAFT' : 'PENDING_REVIEW', reviews: [],
      availableNativeChannels: available,
      distributions: [{ id: 1, runtimeKey: 'codex' }, { id: 2, runtimeKey: 'pi' }],
    }],
  }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = []
    if (url.includes('/auth/me')) data = { id: 'reviewer', platformRoles: [draft ? 'SUPER_ADMIN' : 'PLUGIN_ADMIN'] }
    else if (init?.method === 'POST') writes.push({ url, body: JSON.parse(String(init.body)) })
    else if (url.endsWith('/projects/10')) data = project
    else if (url.includes('/projects?')) data = { items: [project], total: 1 }
    else if (url.includes('/files?')) data = { files: [] }
    else if (url.endsWith('/settings')) data = {}
    return Response.json({ code: 0, data, msg: 'ok' })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PluginManagementPage /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: /@global\/sample/ }))
  fireEvent.click(await screen.findByText('v1.2.0'))
  const hosted = await screen.findByLabelText('xthub hosting (required)')
  expect(hosted).toMatchObject({ checked: true, disabled: true })
  for (const [channel, label] of [['GIT', /Git marketplace/], ['NPM', /npm registry \(Pi\)/]] as const) {
    const input = screen.queryByLabelText(label)
    if (available.includes(channel)) expect(input).toMatchObject({ checked: false })
    else expect(input).toBeNull()
    if (selected.includes(channel)) fireEvent.click(input!)
  }
  fireEvent.change(screen.getByLabelText('Review notes'), { target: { value: 'Reviewed' } })
  const submit = action === 'reject' ? 'Reject' : draft ? 'Approve draft directly' : 'Approve and queue publication'
  fireEvent.click(screen.getByRole('button', { name: submit }))
  await waitFor(() => expect(writes).toEqual([{
    url: expect.stringContaining('/releases/11/' + action),
    body: { notes: 'Reviewed', runtimeTestResult: 'UNKNOWN', ...(action === 'reject' ? {} : { nativeChannels: selected }) },
  }]))
  client.clear()
})

it('creates a namespace plugin draft through the management form', async () => {
  await i18n.changeLanguage('en')
  const writes: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = null
    if (url.includes('/auth/me')) data = { id: 'owner', platformRoles: ['USER'] }
    else if (url.endsWith('/projects') && init?.method === 'POST') {
      writes.push(JSON.parse(String(init.body)))
      data = { id: 10, namespaceId: 7, namespace: 'team', slug: 'sample', displayName: 'Sample', visibility: 'PRIVATE', status: 'ACTIVE', releases: [] }
    } else if (url.includes('/projects/10')) data = { id: 10, namespaceId: 7, namespace: 'team', slug: 'sample', displayName: 'Sample', visibility: 'PRIVATE', status: 'ACTIVE', releases: [] }
    else if (url.includes('/projects')) data = { items: [], total: 0, page: 0, size: 20 }
    else if (url.includes('/namespaces')) data = [{ id: 7, slug: 'team', displayName: 'Team', status: 'ACTIVE' }]
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PluginManagementPage /></QueryClientProvider>)
  await waitFor(() => expect(screen.getAllByRole('option', { name: 'Team' }).length).toBeGreaterThan(0), { timeout: 10000 })
  const createDetails = screen.getByText('Create project', { selector: 'summary' }).closest('details')!
  expect(createDetails.open).toBe(false)
  fireEvent.click(screen.getByText('Create project', { selector: 'summary' }))
  fireEvent.change(screen.getByLabelText('Namespace'), { target: { value: '7' } })
  fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'sample' } })
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Sample' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create project' }))
  await waitFor(() => expect(writes).toEqual([{
    namespaceId: 7, slug: 'sample', displayName: 'Sample', summary: '', visibility: 'PRIVATE',
  }]))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Sample' })).toBeTruthy())
  client.clear()
})

it.each(['submit', 'direct-publish', 'save-error'])('saves the visible draft before %s', async mode => {
  await i18n.changeLanguage('en')
  const requests: string[] = []
  const release = {
    id: 22, version: '2.0.0', status: 'DRAFT', reviews: [], changelog: 'Before',
    availableNativeChannels: [], distributions: [{ id: 1, runtimeKey: 'codex' }],
  }
  const project = {
    id: 10, namespaceId: 7, namespace: 'team', slug: 'sample', displayName: 'Sample', visibility: 'PRIVATE',
    canManage: true, canReview: true, releases: [release],
  }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = []
    if (url.includes('/auth/me')) data = { id: 'owner', platformRoles: ['SUPER_ADMIN'] }
    else if (url.includes('/projects?')) data = { items: [project], total: 1 }
    else if (url.endsWith('/projects/10')) data = project
    else if (url.endsWith('/settings')) data = {}
    else if (url.includes('/files?')) data = { files: [] }
    else if (init?.method === 'PATCH') {
      requests.push('save ' + JSON.parse(String(init.body)).changelog)
      if (mode === 'save-error') return Response.json({ code: 400, msg: 'Cannot save notes' }, { status: 400 })
      release.changelog = 'After'
      data = release
    } else if (init?.method === 'POST') requests.push(url.split('/').pop()!)
    return Response.json({ code: 0, data, msg: 'ok' })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PluginManagementPage /></QueryClientProvider>)
  fireEvent.click(await screen.findByText('v2.0.0'))
  const notes = await screen.findByDisplayValue('Before')
  fireEvent.change(notes, { target: { value: 'After' } })
  if (mode === 'direct-publish') fireEvent.change(screen.getByLabelText('Review notes'), { target: { value: 'Reviewed' } })
  fireEvent.click(screen.getByRole('button', { name: mode === 'direct-publish' ? 'Approve draft directly' : 'Submit for review' }))
  if (mode === 'save-error') {
    await screen.findByRole('alert')
    expect(requests).toEqual(['save After'])
    expect(notes).toMatchObject({ value: 'After', disabled: false })
  } else {
    await waitFor(() => expect(requests).toEqual(['save After', mode]))
  }
  client.clear()
})
