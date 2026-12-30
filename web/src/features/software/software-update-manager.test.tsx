// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { useSoftwareUpdateCatalog } from './use-software-update-catalog'
import type { SoftwarePackage } from '@/api/types'
import { SoftwareUpdateManager, SoftwareUpdateSourceManager } from './software-update-manager'

function Manager({ release }: { release: { id: number; packages: SoftwarePackage[]; displayVersion?: string } }) {
  const catalog = useSoftwareUpdateCatalog([{ displayVersion: 'Release', ...release }])
  return <SoftwareUpdateManager entry={catalog[0]} catalog={catalog} />
}

vi.mock('react-i18next', async () => ({ ...await vi.importActual<typeof import('react-i18next')>('react-i18next'), useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('requires a fresh human NSIS confirmation before linking a Windows Electron installer', async () => {
  document.cookie = 'XSRF-TOKEN=test'
  const writes: unknown[] = []
  const draft = { id: 5, status: 'DRAFT', protocol: 'ELECTRON', tag: 'v1.2.3', assets: [], targetOs: 'WINDOWS', targetArch: 'X86_64', channel: 'stable', variant: 'default' }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') writes.push(JSON.parse(String(init.body)))
    return new Response(JSON.stringify({ code: 0, data: init?.method === 'POST' ? {} : [draft] }))
  }))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Manager release={{ id: 7, packages: [{ id: 9, revisionNo: 1, status: 'PUBLISHED', targetOs: 'WINDOWS', targetArch: 'X86_64', format: 'EXE', installer: null, productKey: null, supportedModes: ['download-only'], originalFullVersion: '1.2.3', fileName: 'setup.exe', byteSize: 3, sha256: 'fixture', confirmedBy: 'admin', targetDistro: null, applicabilityNote: null, confirmedAt: '2026-10-15T00:00:00Z', publishedAt: '2026-10-15T00:00:00Z' }] }} />
  </QueryClientProvider>)
  await screen.findByText('v1.2.3')
  fireEvent.change(screen.getByLabelText('softwareUpdates.installer'), { target: { value: '9' } })
  fireEvent.change(screen.getByLabelText('softwareUpdates.path'), { target: { value: 'dist/setup.exe' } })
  const link = screen.getByRole('button', { name: 'softwareUpdates.link' }) as HTMLButtonElement
  expect(link.disabled).toBe(true)
  const confirmation = screen.getByRole('checkbox', { name: 'softwareUpdates.confirmNsis' }) as HTMLInputElement
  expect(confirmation.checked).toBe(false)
  fireEvent.click(confirmation)
  expect(link.disabled).toBe(false)
  fireEvent.click(link)
  await waitFor(() => expect(writes).toEqual([{ packageRevisionId: 9, relativePath: 'dist/setup.exe', confirmedInstallerFamily: 'NSIS' }]))
  await waitFor(() => expect(confirmation.checked).toBe(false))
})

it('shows the selected native channel address and explicit migration configuration', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify({ code: 0, data:
    url.includes('/update-source')
      ? { applicationId: 7, anonymousEnabled: false, channels: [{ id: 2, slug: 'mac-stable', virtualProjectPath: 'apps/demo', targetReleaseId: 5 }] }
      : [{ id: 5, protocol: 'ELECTRON', targetOs: 'MACOS', channel: 'stable', assets: [{ role: 'METADATA', relativePath: 'dist/latest-mac.yml' }] }],
  }))))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SoftwareUpdateSourceManager appId={7} appSlug="demo" />
  </QueryClientProvider>)
  const address = await screen.findByLabelText('softwareUpdates.feedUrl')
  expect((address as HTMLInputElement).value).toBe(`${window.location.origin}/updates/demo/mac-stable/latest-mac.yml`)
  expect(screen.getByText('softwareUpdates.migrationHint')).toBeTruthy()
  expect(screen.getByText('softwareUpdates.sourceDisabled')).toBeTruthy()
  expect(screen.getByText(/"provider": "generic"/).textContent).toContain('mac-stable/')
  expect(screen.getByText(/"provider": "gitlab"/).textContent).toContain('"baseUrl"')
  expect(screen.getByText(/"provider": "gitlab"/).textContent).toContain('"owner": "apps"')
  expect(screen.getByText(/"provider": "gitlab"/).textContent).toContain('"repo": "demo"')
  expect(screen.getByText(/"provider": "gitlab"/).textContent).toContain('"artifactPath": "dist"')
})

it('does not offer a legacy GitLab configuration without the original native metadata filename', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify({ code: 0, data:
    url.includes('/update-source')
      ? { applicationId: 7, anonymousEnabled: true, channels: [{ id: 2, slug: 'mac-stable', virtualProjectPath: 'apps/demo', targetReleaseId: 5 }] }
      : [{ id: 5, protocol: 'ELECTRON', targetOs: 'MACOS', channel: 'stable', assets: [{ role: 'METADATA', relativePath: 'dist/native.json' }] }],
  }))))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SoftwareUpdateSourceManager appId={7} appSlug="demo" />
  </QueryClientProvider>)
  await screen.findByLabelText('softwareUpdates.feedUrl')
  expect(screen.queryByText(/"provider": "gitlab"/)).toBeNull()
})

it('creates a snapshot from an empty release and presents server validation failures', async () => {
  const requests: string[] = []
  const draft = { id: 5, status: 'DRAFT', machineVersion: '1.2.3', tag: 'v1.2.3', assets: [], targetOs: 'WINDOWS', targetArch: 'X86_64', channel: 'stable', variant: 'default' }
  let created = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${url}`)
    if (url.endsWith('/validate')) return new Response(JSON.stringify({ code: 400, msg: 'Missing installer or metadata' }), { status: 400 })
    if (init?.method === 'POST') { created = true; return new Response(JSON.stringify({ code: 0, data: draft })) }
    return new Response(JSON.stringify({ code: 0, data: created ? [draft] : [] }))
  }))
  document.cookie = 'XSRF-TOKEN=test'
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Manager release={{ id: 7, packages: [] }} />
  </QueryClientProvider>)
  fireEvent.change(screen.getByLabelText('softwareUpdates.machineVersion'), { target: { value: '1.2.3' } })
  fireEvent.click(screen.getByRole('button', { name: 'softwareUpdates.create' }))
  await screen.findByText('v1.2.3')
  fireEvent.click(screen.getByRole('button', { name: 'softwareUpdates.validate' }))
  await screen.findByRole('alert')
  expect(screen.getByRole('alert').textContent).toContain('Missing installer or metadata')
  await waitFor(() => expect(requests).toContain('POST /api/v1/admin/software/update-releases/5/validate'))
})

it('keeps anonymous reads off until the application administrator explicitly enables them', async () => {
  const changes: unknown[] = []
  let enabled = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/update-source')) {
      if (init?.method === 'PUT') { changes.push(JSON.parse(String(init.body))); enabled = true }
      return new Response(JSON.stringify({ code: 0, data: { applicationId: 7, anonymousEnabled: enabled, channels: [] } }))
    }
    return new Response(JSON.stringify({ code: 0, data: [] }))
  }))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SoftwareUpdateSourceManager appId={7} appSlug="demo" />
  </QueryClientProvider>)
  const toggle = await screen.findByRole('checkbox', { name: 'softwareUpdates.anonymous' })
  await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false))
  expect((toggle as HTMLInputElement).checked).toBe(false)
  fireEvent.click(toggle)
  await waitFor(() => expect(changes).toEqual([{ anonymousEnabled: true }]))
})

it('offers withdrawal and hides existing-file mutations for a published snapshot', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 0, data: [{ id: 5, tag: 'v1.2.3', status: 'PUBLISHED', assets: [], targetOs: 'WINDOWS', targetArch: 'X86_64', channel: 'stable', variant: 'default' }] }))))
  render(<QueryClientProvider client={new QueryClient()}><Manager release={{ id: 7, packages: [] }} /></QueryClientProvider>)
  await screen.findByRole('button', { name: 'softwareUpdates.withdraw' })
  expect(screen.queryByRole('button', { name: 'softwareUpdates.upload' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'softwareUpdates.link' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'softwareUpdates.deleteDraft' })).toBeNull()
})

it('prefills a SemVer and the only compatible target while leaving Pi version for explicit input', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 0, data: [] }))))
  const pkg: SoftwarePackage = {
    id: 9, revisionNo: 1, status: 'PUBLISHED', targetOs: 'WINDOWS', targetArch: 'X86_64', format: 'ZIP', installer: null, productKey: null, supportedModes: ['download-only', 'unattended'],
    originalFullVersion: '1.4.3', fileName: 'app.zip', byteSize: 3, sha256: 'fixture', confirmedBy: 'admin',
    targetDistro: null, applicabilityNote: null, confirmedAt: null, publishedAt: null,
  }
  render(<QueryClientProvider client={new QueryClient()}>
    <Manager release={{ id: 7, displayVersion: 'v1.4.3-rc.1', packages: [pkg] }} />
  </QueryClientProvider>)
  const value = (key: string) => (screen.getByLabelText(`softwareUpdates.${key}`) as HTMLInputElement).value
  expect(value('machineVersion')).toBe('1.4.3-rc.1')
  expect(value('channel')).toBe('preview')
  expect(value('protocol')).toBe('BAIZE')
  expect(value('piVersion')).toBe('')
  expect((screen.getByRole('button', { name: 'softwareUpdates.create' }) as HTMLButtonElement).disabled).toBe(true)
})

it('leaves a business label blank and derives the Mac platform from the package', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 0, data: [] }))))
  render(<QueryClientProvider client={new QueryClient()}>
    <Manager release={{ id: 7, displayVersion: 'Autumn 2026', packages: [{
      id: 9, revisionNo: 1, status: 'PUBLISHED', targetOs: 'MACOS', targetArch: 'ARM64', format: 'ZIP', installer: null, productKey: null, supportedModes: ['download-only', 'unattended'],
      originalFullVersion: '1.4.3', fileName: 'app.zip', byteSize: 3, sha256: 'fixture', confirmedBy: 'admin',
      targetDistro: null, applicabilityNote: null, confirmedAt: null, publishedAt: null,
    }] }} />
  </QueryClientProvider>)
  expect((screen.getByLabelText('softwareUpdates.machineVersion') as HTMLInputElement).value).toBe('')
  expect((screen.getByLabelText('softwareUpdates.os') as HTMLSelectElement).value).toBe('MACOS')
  expect((screen.getByLabelText('softwareUpdates.arch') as HTMLSelectElement).value).toBe('ARM64')
})

it('restores the last successful channel per app from fresh server data without preselecting a release', async () => {
  const channels = [
    { id: 10, slug: 'windows-stable', virtualProjectPath: 'team/app' },
    { id: 11, slug: 'mac-stable', virtualProjectPath: 'apps/demo' },
  ]
  const writes: unknown[] = []
  document.cookie = 'XSRF-TOKEN=test'
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      writes.push(body)
      if (body.slug !== channels[0].slug) return Response.json({ code: 400, msg: 'Rejected' }, { status: 400 })
      Object.assign(channels[0], body)
      return Response.json({ code: 0, data: channels[0] })
    }
    const data = url.includes('update-source') ? { anonymousEnabled: false, channels: url.includes('/7/') ? channels : [] }
      : [{ id: 5, tag: 'v1.0.0', targetOs: 'WINDOWS', targetArch: 'X86_64', channel: 'stable', variant: 'default' }]
    return Response.json({ code: 0, data })
  }))
  const form = (appId: number) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SoftwareUpdateSourceManager appId={appId} appSlug={appId === 7 ? 'demo' : 'other'} />
  </QueryClientProvider>
  const view = render(form(7))
  const path = () => screen.getByLabelText('softwareUpdates.project') as HTMLInputElement
  const slug = () => screen.getByLabelText('softwareUpdates.channelSlug')
  const save = () => screen.getByRole('button', { name: 'softwareUpdates.saveChannel' })
  await waitFor(() => expect(slug()).toMatchObject({ value: 'mac-stable' }))
  fireEvent.change(slug(), { target: { value: 'windows-stable' } })
  expect(path().value).toBe('team/app')
  fireEvent.change(path(), { target: { value: 'apps/demo' } })
  expect(screen.getByRole('alert').textContent).toBe('softwareUpdates.pathTaken')
  fireEvent.click(screen.getByText('softwareUpdates.useSaved'))
  expect(path().value).toBe('team/app')
  fireEvent.change(path(), { target: { value: 'team/custom' } })
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '5' } })
  fireEvent.click(save())
  await screen.findByText(/windows-stable → team\/custom/)
  expect(writes[0]).toMatchObject({ slug: 'windows-stable', virtualProjectPath: 'team/custom', targetReleaseId: 5 })
  fireEvent.change(slug(), { target: { value: 'preview' } })
  expect(path().value).toBe('apps/demo-preview')
  fireEvent.click(save())
  await screen.findByText('Rejected')
  view.rerender(form(8))
  await waitFor(() => expect(path().value).toBe('apps/other'))
  channels[0].virtualProjectPath = 'team/renamed'
  view.rerender(form(7))
  await waitFor(() => expect(path().value).toBe('team/renamed'))
  expect(slug()).toMatchObject({ value: 'windows-stable' })
  expect(screen.getByRole('combobox')).toMatchObject({ value: '' })
  expect(save()).toMatchObject({ disabled: true })
  localStorage.removeItem('/admin/software/7/last-channel')
})
