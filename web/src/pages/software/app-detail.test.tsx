// @vitest-environment jsdom

import { cleanup, fireEvent, render } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

vi.mock('react-i18next', async () => {
  const actual = await vi.importActual<typeof import('react-i18next')>('react-i18next')
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
      i18n: { language: 'en' },
    }),
  }
})

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useParams: () => ({ slug: 'demo-app' }),
}))

vi.mock('@/shared/lib/date-time', () => ({
  formatLocalDateTime: (value: string) => value,
}))

vi.mock('@/shared/ui/card', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
}))

vi.mock('@/shared/ui/button', async () => ({
  ...await vi.importActual<typeof import('@/shared/ui/button')>('@/shared/ui/button'),
  Button: ({ children, onClick, disabled }: {
    children: ReactNode
    onClick?: () => void
    disabled?: boolean
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>{children}</button>
  ),
}))

vi.mock('@/shared/ui/table', () => ({
  Table: ({ children }: { children: ReactNode }) => children,
  TableBody: ({ children }: { children: ReactNode }) => children,
  TableCell: ({ children }: { children: ReactNode }) => children,
  TableHead: ({ children }: { children: ReactNode }) => children,
  TableHeader: ({ children }: { children: ReactNode }) => children,
  TableRow: ({ children }: { children: ReactNode }) => children,
}))

const cache = new QueryClient()
const catalogKey = ['capability-catalog', null, 'SOFTWARE', '', 0]
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tanstack/react-query')>(),
  useQueryClient: () => cache,
}))
const updateIcon = vi.fn()
const useAppDetail = vi.fn()
const useCreateDownloadSession = vi.fn()
const useAuth = vi.hoisted(() => vi.fn())
vi.mock('@/features/auth/use-auth', () => ({ useAuth }))
vi.mock('@/features/software/use-software-queries', () => ({
  useAppDetail: (slug: string | undefined) => useAppDetail(slug),
  useSetSoftwareIcon: () => ({ reset: vi.fn(), mutate: updateIcon, isPending: false }),
  useCreateDownloadSession: () => useCreateDownloadSession(),
}))

import { SoftwareAppDetailPage } from './app-detail'

const detail = {
  id: 7,
  slug: 'demo-app',
  name: 'Demo App',
  description: 'A demo application',
  iconObjectKey: null,
  iconVersion: null,
  categoryCode: 'dev',
  categoryName: 'Development',
  status: 'PUBLISHED',
  createdAt: '2026-01-01T00:00:00Z',
  releases: [
    {
      id: 3,
      displayVersion: '1.0.0',
      releaseNotes: 'First release',
      publishedAt: '2026-02-01T00:00:00Z',
      packageCount: 1,
      packages: [
        {
          id: 11,
          revisionNo: 1,
          status: 'PUBLISHED',
          targetOs: 'windows',
          targetArch: 'x86_64',
          targetDistro: null,
          format: 'msi',
          originalFullVersion: '1.0.0.42',
          fileName: 'demo-1.0.0.msi',
          byteSize: 5 * 1024 * 1024,
          sha256: 'abc',
          applicabilityNote: null,
          confirmedBy: 'admin',
          confirmedAt: '2026-02-01T00:00:00Z',
          publishedAt: '2026-02-01T00:00:00Z',
        },
        {
          id: 12,
          revisionNo: 1,
          status: 'TAKEN_DOWN',
          targetOs: 'linux',
          targetArch: 'arm64',
          targetDistro: null,
          format: 'deb',
          originalFullVersion: '1.0.0.42',
          fileName: 'demo-1.0.0.deb',
          byteSize: 4 * 1024 * 1024,
          sha256: 'def',
          applicabilityNote: null,
          confirmedBy: 'admin',
          confirmedAt: '2026-02-01T00:00:00Z',
          publishedAt: null,
        },
      ],
      recommendations: [],
    },
  ],
}

describe('SoftwareAppDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cache.setQueryData(catalogKey, { items: [] })
    useAuth.mockReturnValue({ user: { userId: 'member' }, isLoading: false })
    useAppDetail.mockReturnValue({ data: detail, isLoading: false })
    useCreateDownloadSession.mockReturnValue({
      // hash-only URL: jsdom performs hash navigation natively, letting the
      // test observe the redirect without spying on location.assign
      mutateAsync: vi.fn().mockResolvedValue({ downloadUrl: '#download-token' }),
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
    cache.clear()
  })

  it('formats release notes without activating embedded HTML, remote images or unsafe links', () => {
    const releaseNotes = '## Fixes\n\n- **Startup**\n\n<script>alert(1)</script>\n\n[bad](javascript:alert) ![demo](https://example.org/demo)'
    useAppDetail.mockReturnValue({
      data: { ...detail, releases: [{ ...detail.releases[0], releaseNotes }] }, isLoading: false,
    })
    const view = render(<SoftwareAppDetailPage />)
    expect(view.getByRole('heading', { name: 'Fixes' })).toBeTruthy()
    expect(view.getByText('Startup').tagName).toBe('STRONG')
    expect(view.container.querySelector('script, img[src*="example.org"], a[href^="javascript:"]')).toBeNull()
  })

  it('shows the managed icon but hides editing from members and falls back on load failure', () => {
    useAppDetail.mockReturnValue({ data: { ...detail, iconVersion: 'revision1' }, isLoading: false })
    const view = render(<SoftwareAppDetailPage />)
    const icon = view.container.querySelector('img[src$="/software/apps/7/icon/revision1"]')
    expect(icon).toBeTruthy()
    expect(view.queryByText('softwareAdmin.replaceIcon')).toBeNull()
    expect(view.queryByText('softwareAdmin.editProfile')).toBeNull()
    fireEvent.error(icon!)
    expect(view.container.querySelector('img[src$="/icon/revision1"]')).toBeNull()
    expect(view.container.querySelector('.market-icon svg')).toBeTruthy()
  })

  it('lets a software admin preview and save the default icon', () => {
    useAuth.mockReturnValue({ user: { userId: 'admin', platformRoles: ['SOFTWARE_ADMIN'] }, isLoading: false })
    useAppDetail.mockReturnValue({ data: { ...detail, iconVersion: 'revision2' }, isLoading: false })
    const view = render(<SoftwareAppDetailPage />)
    expect(view.getByRole('button', { name: 'softwareAdmin.editProfile' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.replaceIcon' }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.defaultIcon' }))
    expect(updateIcon).not.toHaveBeenCalled()
    fireEvent.click(view.getByRole('button', { name: 'common.save' }))
    expect(updateIcon).toHaveBeenCalledWith(null, expect.any(Object))
  })

  it('renders only published packages per release', () => {
    const html = renderToStaticMarkup(<SoftwareAppDetailPage />)

    expect(useAppDetail).toHaveBeenCalledWith('demo-app')
    expect(html).toContain('Demo App')
    expect(html).toContain('demo-1.0.0.msi')
    expect(html).not.toContain('demo-1.0.0.deb')
    expect(html).toContain('windows/x86_64')
  })

  it('shows administrator recommendations and the declared applicability independently', () => {
    const release = detail.releases[0]
    useAppDetail.mockReturnValue({ isLoading: false, data: { ...detail, releases: [{ ...release,
      packages: [{ ...release.packages[0], applicabilityNote: 'Windows 11 build 22631 only' }],
      recommendations: [{ id: 9, packageRevisionId: 11, targetOs: 'WINDOWS', targetArch: 'X86_64',
        targetDistro: null, format: 'MSI', note: 'Validated by desktop operations' }],
    }] } })
    const html = renderToStaticMarkup(<SoftwareAppDetailPage />)
    expect(html).toContain('softwareAppDetail.recommendations')
    expect(html).toContain('Windows 11 build 22631 only')
    expect(html).toContain('Validated by desktop operations')
  })

  it('navigates to the download session URL when downloading', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ downloadUrl: '#download-token' })
    useCreateDownloadSession.mockReturnValue({ mutateAsync, isPending: false })

    const view = render(<SoftwareAppDetailPage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAppDetail.download' }))

    await vi.waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith(11)
    })
    await vi.waitFor(() => {
      expect(window.location.hash).toBe('#download-token')
    })
    expect(cache.getQueryState(catalogKey)?.isInvalidated).toBe(true)
  })

  it('copies the exact portable package command and hides it for native installers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const release = detail.releases[0]
    useAppDetail.mockReturnValue({ data: { ...detail, cliCommand: 'demo', releases: [{
      ...release, packages: [...release.packages, { ...release.packages[0], id: 17, fileName: 'demo.zip', format: 'ZIP' }],
    }] } })
    const view = render(<SoftwareAppDetailPage />)
    expect(view.queryByText(/xthub install/)).toBeNull()
    fireEvent.click(view.getByRole('radio', { name: /demo.zip/ }))
    const command = `xthub install tool:demo-app --package-id 17 --registry ${location.origin}/`
    expect(view.getByText(command)).toBeTruthy()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    try {
      fireEvent.click(view.getByRole('button', { name: 'softwareAppDetail.copy' }))
      await view.findByText('softwareAppDetail.copied')
      expect(writeText).toHaveBeenCalledWith(command)
    } finally { vi.unstubAllGlobals() }
  })

  it('offers a direct package download to guests', () => {
    useAuth.mockReturnValue({ user: null, isLoading: false })
    const view = render(<SoftwareAppDetailPage />)
    const link = view.getByRole('link', { name: 'softwareAppDetail.download' })
    expect(link.getAttribute('href')).toBe('/api/v1/software/packages/11/download')
    link.addEventListener('click', event => event.preventDefault())
    fireEvent.click(link)
    expect(cache.getQueryState(catalogKey)?.isInvalidated).toBe(true)
    expect(view.queryByRole('button', { name: 'softwareAppDetail.download' })).toBeNull()
  })

  it('uses the selected package id and hides revoked packages and recommendations', async () => {
    const release = detail.releases[0]
    useAppDetail.mockReturnValue({ data: { ...detail, releases: [{
      ...release,
      packages: [...release.packages, { ...release.packages[0], id: 17, fileName: 'portable.zip', format: 'zip' }],
      recommendations: [{ id: 1, packageRevisionId: 12, note: 'revoked' }],
    }] } })
    const mutateAsync = vi.fn().mockRejectedValue(new Error('expired'))
    useCreateDownloadSession.mockReturnValue({ mutateAsync, isPending: false })
    const view = render(<SoftwareAppDetailPage />)
    expect(view.getAllByRole('radio')).toHaveLength(2)
    expect(view.queryByText(/revoked/)).toBeNull()
    fireEvent.click(view.getByRole('radio', { name: /portable/ }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAppDetail.download' }))
    expect(mutateAsync).toHaveBeenCalledWith(17)
    expect((await view.findByRole('alert')).textContent).toContain('expired')
    expect(cache.getQueryState(catalogKey)?.isInvalidated).toBe(false)
  })

  it('renders loading and not-found states', () => {
    useAppDetail
      .mockReturnValueOnce({ data: undefined, isLoading: true })
      .mockReturnValueOnce({ data: undefined, isLoading: false })

    expect(renderToStaticMarkup(<SoftwareAppDetailPage />)).toContain('common.loading')
    expect(renderToStaticMarkup(<SoftwareAppDetailPage />)).toContain('softwareAppDetail.notFound')
  })
})
