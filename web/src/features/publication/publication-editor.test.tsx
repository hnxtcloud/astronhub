// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { softwareApi } from '@/api/client'
import { extractWindowsSoftwareIcon } from '@/features/software/windows-exe-icon'
import { PublicationEditor } from './publication-editor'
import { publicationApi, type PublicationTask } from './publication-api'

vi.mock('@/features/software/windows-exe-icon', () => ({ extractWindowsSoftwareIcon: vi.fn() }))

vi.mock('react-i18next', async () => ({
  ...await vi.importActual<typeof import('react-i18next')>('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}))
afterEach(() => { cleanup(); sessionStorage.clear(); document.cookie = 'XSRF-TOKEN=; Max-Age=0; path=/'; vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

it('restores edits after leaving before debounce and saves through the owned task API', async () => {
  document.cookie = 'XSRF-TOKEN=publication-test; path=/'
  const writes: Record<string, unknown>[] = []
  const task = { id: 'draft-task', status: 'DRAFT', revision: 3, materialReady: true, fileName: 'skill.zip', byteSize: 120,
    draft: { type: 'SKILL', name: 'example-skill', slug: 'example-skill', version: '1.0.0', namespace: 'team', visibility: 'PRIVATE' },
    progress: { phase: 'MATERIAL', results: [], warnings: [] } }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = task
    if (url.includes('/auth/me')) data = { userId: 'publisher', platformRoles: [] }
    else if (url.includes('/namespaces')) data = [{ id: 7, slug: 'team', displayName: 'Team', status: 'ACTIVE' }]
    else if (url.includes('/skill-target')) data = { resourceId: 12, version: '1.0.0' }
    else if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { revision: number; draft: typeof task.draft }
      writes.push(body); Object.assign(task, { revision: body.revision + 1, draft: body.draft })
    }
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PublicationEditor taskId="draft-task" onTaskChange={() => {}} /></QueryClientProvider>)
  await screen.findByDisplayValue('example-skill')
  expect(screen.queryByLabelText('publication.type')).toBeNull()
  fireEvent.change(screen.getByLabelText('skillDetail.displayName'), { target: { value: '数据助手' } })
  fireEvent.change(screen.getByLabelText('skillDetail.displaySummary'), { target: { value: '汇总表格' } })
  fireEvent.click(await screen.findByRole('button', { name: '1.1.0' }))
  expect(screen.getByDisplayValue('1.1.0')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('publication.visibility'), { target: { value: 'PUBLIC' } })
  cleanup()
  render(<QueryClientProvider client={client}><PublicationEditor taskId="draft-task" onTaskChange={() => {}} /></QueryClientProvider>)
  expect((screen.getByLabelText('publication.visibility') as HTMLSelectElement).value).toBe('PUBLIC')
  await waitFor(() => expect(writes.length).toBe(1), { timeout: 4000 })
  expect(writes[0]).toMatchObject({ revision: 3, draft: {
    namespace: 'team', visibility: 'PUBLIC', slug: 'example-skill', name: '数据助手', description: '汇总表格', version: '1.1.0',
  } })
  client.clear()
})

it('starts another publication once a task is complete', async () => {
  document.cookie = 'XSRF-TOKEN=publication-test; path=/'
  const completed = { id: 'done-task', status: 'COMPLETE', revision: 9, materialReady: true, fileName: 'skill.zip', byteSize: 120,
    draft: { type: 'SKILL', name: 'example-skill', slug: 'example-skill', version: '1.0.0', namespace: 'team', visibility: 'PRIVATE' },
    progress: { phase: 'DONE', results: [], warnings: [] } }
  const fresh = { ...completed, id: 'fresh-task', status: 'DRAFT', revision: 1, progress: { phase: 'MATERIAL', results: [], warnings: [] } }
  let current: unknown = completed
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = current
    if (url.includes('/auth/me')) data = { userId: 'publisher', platformRoles: [] }
    else if (url.includes('/namespaces')) data = [{ id: 7, slug: 'team', displayName: 'Team', status: 'ACTIVE' }]
    else if (url.includes('/skill-target')) data = { resourceId: 12, version: '1.0.0' }
    else if (init?.method === 'POST' && url.includes('/publications') && !url.includes('material-upload')) current = data = fresh
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const onTaskChange = vi.fn(), onNew = vi.fn()
  const view = render(<QueryClientProvider client={client}><PublicationEditor taskId="done-task" onTaskChange={onTaskChange} onNew={onNew} /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'publication.publishAnother' }))
  expect(onNew).toHaveBeenCalledTimes(1)
  // The page drops the finished task id, so the editor returns to an empty upload form and the next upload creates a new task.
  view.rerender(<QueryClientProvider client={client}><PublicationEditor onTaskChange={onTaskChange} onNew={onNew} /></QueryClientProvider>)
  fireEvent.change(await screen.findByLabelText('publication.material'), { target: { files: [new File(['zip'], 'next.zip')] } })
  await waitFor(() => expect(onTaskChange).toHaveBeenCalledWith('fresh-task'))
  client.clear()
})

it('extracts a ZIP icon and saves it after software publication completes', async () => {
  document.cookie = 'XSRF-TOKEN=publication-test; path=/'
  const draft = { type: 'SOFTWARE', appId: 1, name: 'Demo App', slug: 'demo-app', version: '1.0.0',
    format: 'zip', targetOs: 'windows', targetArch: 'x86_64', visibility: 'PRIVATE' } as const
  const initial = { id: 'zip-task', status: 'DRAFT', revision: 1, materialReady: false, fileName: 'portable.zip', byteSize: 120,
    draft, progress: { phase: 'MATERIAL', results: [], warnings: [], detectedType: 'SOFTWARE' } } as unknown as PublicationTask
  const ready = { ...initial, revision: 2, materialReady: true } as PublicationTask
  const completed = { ...ready, status: 'COMPLETE', revision: 3,
    progress: { phase: 'DONE', warnings: [], results: [{ type: 'SOFTWARE', resourceId: 1, slug: 'demo-app', status: 'SUCCESS' }] } } as PublicationTask
  const icon = new File(['icon'], 'software-icon.png', { type: 'image/png' })
  const app = { id: 1, name: 'Demo App', slug: 'demo-app', description: null, iconObjectKey: null, iconVersion: null,
    categoryCode: null, categoryName: null, createdAt: '', status: 'DRAFT', updatedAt: '', guestAccessEnabled: false, cliCommand: null }
  vi.mocked(extractWindowsSoftwareIcon).mockResolvedValue(icon)
  vi.spyOn(publicationApi, 'create').mockResolvedValue(initial)
  vi.spyOn(publicationApi, 'get').mockResolvedValue(ready)
  vi.spyOn(publicationApi, 'save').mockResolvedValue(ready)
  vi.spyOn(publicationApi, 'material').mockImplementation(async (_task, _file, onProgress) => { onProgress?.(ready); return ready })
  vi.spyOn(publicationApi, 'command').mockResolvedValue(completed)
  vi.spyOn(softwareApi, 'listAdminApps').mockResolvedValue({ items: [app], page: 0, size: 100, total: 1 })
  const setIcon = vi.spyOn(softwareApi, 'setIcon').mockResolvedValue(app)
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const data = url.includes('/auth/me') ? { userId: 'publisher', platformRoles: ['SUPER_ADMIN'] }
      : url.includes('/namespaces') ? [] : null
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const onTaskChange = vi.fn()
  const view = render(<QueryClientProvider client={client}><PublicationEditor type="SOFTWARE" onTaskChange={onTaskChange} /></QueryClientProvider>)
  const file = new File(['zip'], 'portable.zip', { type: 'application/zip' })
  fireEvent.change(await screen.findByLabelText('publication.softwareMaterial'), { target: { files: [file] } })
  await waitFor(() => expect(onTaskChange).toHaveBeenCalledWith('zip-task'))
  view.rerender(<QueryClientProvider client={client}><PublicationEditor type="SOFTWARE" taskId="zip-task" onTaskChange={onTaskChange} /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'publication.submit' }))

  await waitFor(() => expect(extractWindowsSoftwareIcon).toHaveBeenCalledWith(file))
  await waitFor(() => expect(setIcon).toHaveBeenCalledWith(1, icon))
  client.clear()
})

it('shares the prefilled plugin project across hosts and keeps other namespaces out of the preview', async () => {
  document.cookie = 'XSRF-TOKEN=publication-test; path=/'
  const candidates = ['codex', 'pi', 'claude-code'].map(runtime => ({
    id: runtime, runtime, directory: 'package', nativeName: 'harness', version: '1.2.0', suggestedSlug: 'harness', status: 'NEW_PLUGIN',
  }))
  const task = { id: 'plugin-draft', status: 'DRAFT', revision: 3, materialReady: true, fileName: 'plugin.tgz', byteSize: 120,
    draft: { type: 'PLUGIN', projectId: 21, namespace: 'team', visibility: 'PRIVATE', slug: 'my-project' },
    progress: { results: [], warnings: [], preview: { id: 'preview', namespaceId: 7, candidates } } }
  const writes: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let data: unknown = task
    if (url.includes('/auth/me')) data = { userId: 'publisher', platformRoles: [] }
    else if (url.includes('/namespaces')) data = [{ id: 7, slug: 'team', displayName: 'Team', status: 'ACTIVE' },
      { id: 8, slug: 'other', displayName: 'Other', status: 'ACTIVE' }]
    else if (url.includes('/registries')) data = []
    else if (url.includes('/projects?')) data = { page: 0, size: 100, total: 1, items: [
      { id: 21, namespaceId: 7, namespace: 'team', displayName: 'My project', slug: 'my-project', canManage: true, status: 'ACTIVE' },
    ] }
    else if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      writes.push(body.draft.selections)
      data = { ...task, revision: 4, draft: body.draft }
    }
    return new Response(JSON.stringify({ code: 0, data, msg: 'ok' }), { headers: { 'Content-Type': 'application/json' } })
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PublicationEditor type="PLUGIN" taskId="plugin-draft" onTaskChange={() => {}} /></QueryClientProvider>)
  await screen.findByDisplayValue('My project (@team/my-project)')
  expect(screen.getAllByLabelText('pluginImport.target')).toHaveLength(1)
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box))
  fireEvent.change(screen.getByLabelText('publication.visibility'), { target: { value: 'PUBLIC' } })
  fireEvent.click(screen.getByRole('button', { name: 'publication.saveDraft' }))
  await waitFor(() => expect(writes[0]).toEqual(candidates.map(c => ({
    candidateId: c.id, projectId: 21, slug: 'my-project', visibility: 'PUBLIC',
  }))))
  fireEvent.change(screen.getByLabelText('publication.namespace'), { target: { value: 'other' } })
  expect(screen.queryByLabelText('pluginImport.target')).toBeNull()
  expect((screen.getByRole('button', { name: 'publication.submit' }) as HTMLButtonElement).disabled).toBe(true)
  client.clear()
})
