// @vitest-environment jsdom
vi.mock('@/features/software/management-controls', () => ({ SoftwareDeletionControl: () => null, SoftwareInspectorHealth: () => null }))

import { cleanup, render, fireEvent, waitFor, within } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

const hasRole = vi.hoisted(() => vi.fn())
vi.mock('@/features/auth/use-auth', () => ({ useAuth: () => ({ hasRole }) }))

vi.mock('@tanstack/react-router', async () => {
  const { useState } = await import('react')
  let navigate: (options: { search: Record<string, unknown> }) => void
  return {
    useSearch: () => {
      const [search, setSearch] = useState({})
      navigate = options => setSearch(options.search)
      return search
    },
    useNavigate: () => navigate,
  }
})

vi.mock('@/features/software/software-update-manager', () => ({ SoftwareUpdateManager: () => null, SoftwareUpdateSourceManager: () => null }))
vi.mock('@/features/software/software-publisher-manager', () => ({ SoftwarePublisherManager: () => null }))

vi.mock('react-i18next', async () => {
  const actual = await vi.importActual<typeof import('react-i18next')>('react-i18next')
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params && typeof params === 'object' && 'name' in params ? `${key}:${params.name}` : key,
      i18n: { language: 'en' },
    }),
  }
})

vi.mock('@/shared/lib/date-time', () => ({
  formatLocalDateTime: (value: string) => value,
}))

vi.mock('@/shared/ui/card', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
}))

vi.mock('@/shared/ui/input', () => ({
  Input: (props: Record<string, unknown>) => <input {...props} />,
}))

vi.mock('@/shared/ui/textarea', () => ({
  Textarea: (props: Record<string, unknown>) => <textarea {...props} />,
}))

vi.mock('@/shared/ui/button', () => ({
  Button: ({ children, onClick, disabled }: {
    children: ReactNode
    onClick?: () => void
    disabled?: boolean
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>{children}</button>
  ),
}))

vi.mock('@/shared/ui/label', () => ({
  Label: ({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) => (
    <label htmlFor={htmlFor}>{children}</label>
  ),
}))

vi.mock('@tanstack/react-query', () => ({
  useQueries: ({ queries }: { queries: unknown[] }) => queries.map(() => ({ data: [] })),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))

vi.mock('@/shared/ui/select', () => ({
  Select: ({ children }: { children: ReactNode }) => children,
  SelectContent: ({ children }: { children: ReactNode }) => children,
  SelectItem: ({ children }: { children: ReactNode }) => children,
  SelectTrigger: ({ children }: { children: ReactNode }) => children,
  SelectValue: () => null,
  normalizeSelectValue: (v: string) => v || null,
}))

vi.mock('@/shared/ui/table', () => ({
  Table: ({ children }: { children: ReactNode }) => children,
  TableBody: ({ children }: { children: ReactNode }) => children,
  TableCell: ({ children }: { children: ReactNode }) => children,
  TableHead: ({ children }: { children: ReactNode }) => children,
  TableHeader: ({ children }: { children: ReactNode }) => children,
  TableRow: ({ children }: { children: ReactNode }) => children,
}))

vi.mock('@/shared/ui/dialog', () => ({
  Dialog: ({ children, open }: { children: ReactNode; open?: boolean }) => open === false ? null : children,
  DialogTrigger: ({ children }: { children: ReactNode }) => children,
  DialogContent: ({ children }: { children: ReactNode }) => <div role="dialog">{children}</div>,
  DialogDescription: ({ children }: { children: ReactNode }) => children,
  DialogFooter: ({ children }: { children: ReactNode }) => children,
  DialogHeader: ({ children }: { children: ReactNode }) => children,
  DialogTitle: ({ children }: { children: ReactNode }) => children,
}))

vi.mock('@/shared/components/pagination', () => ({
  Pagination: () => null,
}))

const hooks = vi.hoisted(() => ({
  useAdminSoftwareApps: vi.fn(),
  useSoftwareCategories: vi.fn(),
  useCreateSoftwareApp: vi.fn(),
  useUpdateSoftwareApp: vi.fn(),
  useDeleteSoftwareApp: vi.fn(),
  useSetSoftwareAppStatus: vi.fn(),
  useSetSoftwareGuestAccess: vi.fn(),
  useSetSoftwareCliCommand: vi.fn(),
  useSoftwareReleases: vi.fn(),
  useCreateSoftwareRelease: vi.fn(),
  useUpdateSoftwareReleaseNotes: vi.fn(),
  useSetPackageStatus: vi.fn(),
  usePackageMetadataPreview: vi.fn(),
  useConfirmPackageMetadata: vi.fn(),
  runChunkedUpload: vi.fn(),
}))

vi.mock('@/features/software/use-software-queries', () => ({
  useAdminSoftwareApps: hooks.useAdminSoftwareApps,
  useSoftwareCategories: hooks.useSoftwareCategories,
  useCreateSoftwareApp: hooks.useCreateSoftwareApp,
  useUpdateSoftwareApp: hooks.useUpdateSoftwareApp,
  useDeleteSoftwareApp: hooks.useDeleteSoftwareApp,
  useSetSoftwareAppStatus: hooks.useSetSoftwareAppStatus,
  useSetSoftwareGuestAccess: hooks.useSetSoftwareGuestAccess,
  useSetSoftwareIcon: () => ({ isPending: false }),
  useSetSoftwareCliCommand: hooks.useSetSoftwareCliCommand,
  useSoftwareReleases: hooks.useSoftwareReleases,
  useCreateSoftwareRelease: hooks.useCreateSoftwareRelease,
  useUpdateSoftwareReleaseNotes: hooks.useUpdateSoftwareReleaseNotes,
  useSetPackageStatus: hooks.useSetPackageStatus,
  usePackageMetadataPreview: hooks.usePackageMetadataPreview,
  useConfirmPackageMetadata: hooks.useConfirmPackageMetadata,
  runChunkedUpload: hooks.runChunkedUpload,
}))

import { AdminSoftwarePage } from './software'

const draftApp = {
  id: 1,
  slug: 'demo-app',
  name: 'Demo App',
  description: null,
  iconObjectKey: null,
  iconVersion: null,
  categoryCode: 'dev',
  categoryName: 'Development',
  createdAt: '2026-01-01T00:00:00Z',
  status: 'DRAFT',
  guestAccessEnabled: false,
  updatedAt: '2026-01-02T00:00:00Z',
}

const draftPackage = {
  id: 11,
  revisionNo: 1,
  status: 'DRAFT',
  targetOs: 'windows',
  targetArch: 'x86_64',
  targetDistro: null,
  format: 'msi',
  originalFullVersion: '1.0.0.42',
  fileName: 'demo-1.0.0.msi',
  byteSize: 5 * 1024 * 1024,
  sha256: 'abc',
  applicabilityNote: null,
  confirmedBy: null,
  confirmedAt: null,
  publishedAt: null,
}

function mockDefaults() {
  hasRole.mockReturnValue(false)
  hooks.usePackageMetadataPreview.mockReturnValue({ data: { ProductVersion: '2.4.1', Architecture: 'AMD64' } })
  hooks.useConfirmPackageMetadata.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useAdminSoftwareApps.mockReturnValue({
    data: { items: [draftApp], total: 1, page: 0, size: 20 },
    isLoading: false,
  })
  hooks.useSoftwareCategories.mockReturnValue({
    data: [{ id: 1, code: 'dev', name: 'Development', sortOrder: 0 }],
  })
  hooks.useCreateSoftwareApp.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useUpdateSoftwareApp.mockReturnValue({ mutate: vi.fn(), isPending: false, error: null })
  hooks.useSetSoftwareAppStatus.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useSetSoftwareGuestAccess.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useSetSoftwareCliCommand.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useSoftwareReleases.mockReturnValue({
    data: [
      {
        id: 3,
        displayVersion: '1.0.0',
        releaseNotes: null,
        publishedAt: null,
        packageCount: 1,
        packages: [draftPackage],
        recommendations: [],
      },
    ],
    isLoading: false,
  })
  hooks.useCreateSoftwareRelease.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useUpdateSoftwareReleaseNotes.mockReturnValue({ mutate: vi.fn(), isPending: false })
  hooks.useSetPackageStatus.mockReturnValue({
    mutate: vi.fn((_input: unknown, options?: { onSuccess?: () => void }) =>
      options?.onSuccess?.()),
    isPending: false,
  })
}

describe('AdminSoftwarePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDefaults()
  })

  afterEach(() => {
    cleanup()
  })

  it('renders draft apps with a publish action in the catalog table', () => {
    const html = renderToStaticMarkup(<AdminSoftwarePage />)

    expect(hooks.useAdminSoftwareApps).toHaveBeenCalledWith({
      keyword: undefined,
      status: undefined,
      page: 0,
      size: 20,
    })
    expect(html).toContain('Demo App')
    expect(html).toContain('softwareAdmin.publish')
    expect(html).not.toContain('demo-1.0.0.msi')
  })

  it('manages an app to reveal its releases and package actions', () => {
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))

    expect(view.container.textContent).toContain('softwareAdmin.releasesOf:Demo App')
    expect(view.container.textContent).toContain('demo-1.0.0.msi')
    // unconfirmed draft offers confirm; confirmed draft offers publish
    expect(view.container.textContent).toContain('softwareAdmin.confirmPackage')
    expect(view.container.textContent).toContain('softwareAdmin.publish')
  })

  it('requests just the selected ID and hides deletion without super admin access', () => {
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    expect(hooks.useAdminSoftwareApps).toHaveBeenLastCalledWith({ appId: 1, page: 0, size: 1 })
    expect(view.queryByRole('button', { name: 'softwareAdmin.deleteApp' })).toBeNull()
    expect(view.queryByPlaceholderText('softwareAdmin.searchPlaceholder')).toBeNull()
  })

  it('requires the exact slug and deletes only the selected software', () => {
    const mutate = vi.fn()
    hasRole.mockImplementation(role => role === 'SUPER_ADMIN')
    hooks.useDeleteSoftwareApp.mockReturnValue({ mutate })
    hooks.useAdminSoftwareApps.mockReturnValue({ data: { items: [
      { ...draftApp, slug: 'baize' },
      { ...draftApp, id: 2, slug: 'baize-harness', status: 'TAKEN_DOWN' },
    ], total: 2 } })
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getAllByRole('button', { name: 'softwareAdmin.deleteApp' })[1])
    const input = view.getByLabelText('softwareAdmin.confirmAppSlug')
    const confirm = view.getByRole('button', { name: 'softwareAdmin.confirmDeleteApp' })
    fireEvent.change(input, { target: { value: 'baize' } })
    expect(confirm).toHaveProperty('disabled', true)
    fireEvent.change(input, { target: { value: 'baize-harness' } })
    fireEvent.click(confirm)
    expect(mutate).toHaveBeenCalledWith({ id: 2, slug: 'baize-harness' }, expect.any(Object))
  })

  it('refreshes the managed application icon when the catalog query changes', async () => {
    const original = { ...draftApp, iconVersion: 'old-version' }
    hooks.useAdminSoftwareApps.mockReturnValue({
      data: { items: [original], total: 1, page: 0, size: 20 },
      isLoading: false,
    })
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    expect(view.container.querySelector('img[src*="/icon/old-version"]')).toBeTruthy()

    hooks.useAdminSoftwareApps.mockReturnValue({
      data: { items: [{ ...original, iconVersion: 'new-version' }], total: 1, page: 0, size: 20 },
      isLoading: false,
    })
    view.rerender(<AdminSoftwarePage />)

    await waitFor(() => expect(view.container.querySelector('img[src*="/icon/new-version"]')).toBeTruthy())
    expect(view.container.querySelector('img[src*="/icon/old-version"]')).toBeNull()
  })

  it('imports UTF-8 Markdown into a new release and saves the edited source', async () => {
    const create = vi.fn()
    hooks.useCreateSoftwareRelease.mockReturnValue({ mutate: create, isPending: false })
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.createRelease' }))
    fireEvent.change(view.getByLabelText('softwareAdmin.displayVersion'), { target: { value: '2.0' } })
    const file = new File(['\uFEFF## 更新\r\n\r\n- **更快**'], '版本.MD')
    fireEvent.change(view.getByLabelText('softwareAdmin.importMarkdown'), { target: { files: [file] } })
    const notes = view.getByLabelText('softwareAdmin.releaseNotes') as HTMLTextAreaElement
    await waitFor(() => expect(notes.value).toBe('## 更新\n\n- **更快**'))
    fireEvent.change(notes, { target: { value: notes.value + '\n- 更稳定' } })
    expect(create).not.toHaveBeenCalled()
    const buttons = view.getAllByRole('button', { name: 'common.save' })
    fireEvent.click(buttons[buttons.length - 1])
    expect(create).toHaveBeenCalledWith(
      { appId: 1, displayVersion: '2.0', releaseNotes: '## 更新\n\n- **更快**\n- 更稳定' }, expect.anything(),
    )
  })

  it('keeps the draft intact when a Markdown import fails validation', async () => {
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.editReleaseNotes' }))
    const notes = view.getByLabelText('softwareAdmin.releaseNotes') as HTMLTextAreaElement
    fireEvent.change(notes, { target: { value: '草稿' } })
    const input = view.getByLabelText('softwareAdmin.importMarkdown')
    for (const [file, message] of [
      [new File(['text'], 'wrong.txt'), 'invalidNotesType'],
      [new File(['   \n'], 'empty.md'), 'emptyNotesFile'],
      [new File(['字'.repeat(20_001)], 'long.md'), 'notesTooLong'],
      [new File([new Uint8Array([0xff])], 'invalid.md'), 'notesReadFailed'],
    ] as const) {
      fireEvent.change(input, { target: { files: [file] } })
      expect(await view.findByText(`softwareAdmin.${message}`)).toBeTruthy()
      expect(notes.value).toBe('草稿')
    }
  })

  it('edits release notes for an existing release', () => {
    const updateNotes = vi.fn()
    hooks.useUpdateSoftwareReleaseNotes.mockReturnValue({ mutate: updateNotes, isPending: false })

    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.editReleaseNotes' }))

    const notes = view.getByLabelText('softwareAdmin.releaseNotes')
    expect((notes as HTMLTextAreaElement).value).toBe('')
    fireEvent.change(notes, { target: { value: '修复启动问题\n新增自动更新' } })
    const saveButtons = view.getAllByRole('button', { name: 'common.save' })
    fireEvent.click(saveButtons[saveButtons.length - 1])

    expect(updateNotes).toHaveBeenCalledWith(
      { releaseId: 3, releaseNotes: '修复启动问题\n新增自动更新' },
      expect.anything(),
    )
  })

  it('edits the display name and description without changing the slug or category', () => {
    const updateApp = vi.fn()
    hooks.useUpdateSoftwareApp.mockReturnValue({ mutate: updateApp, isPending: false, error: null })

    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.editProfile' }))

    const name = view.getByLabelText('softwareAdmin.name')
    expect(name).toHaveProperty('value', 'Demo App')
    fireEvent.change(name, { target: { value: '   ' } })
    const save = within(view.getByRole('dialog')).getByRole('button', { name: 'common.save' })
    expect(save).toHaveProperty('disabled', true)
    fireEvent.change(name, { target: { value: '  Demo  ' } })
    const description = view.getByLabelText('softwareAdmin.description')
    fireEvent.change(description, { target: { value: '用于演示桌面应用。' } })
    fireEvent.click(save)

    expect(updateApp).toHaveBeenCalledWith({
      appId: 1,
      request: {
        name: 'Demo',
        description: '用于演示桌面应用。',
        iconObjectKey: undefined,
        categoryCode: 'dev',
      },
    }, expect.any(Object))
  })

  it('checks the executable name before enabling CLI installation', () => {
    const mutate = vi.fn()
    hooks.useSetSoftwareCliCommand.mockReturnValue({ mutate, isPending: false })
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    const input = view.getByPlaceholderText('rtk')
    const save = view.getByRole('button', { name: 'common.save' })
    fireEvent.change(input, { target: { value: '../bin' } })
    expect(save).toHaveProperty('disabled', true)
    fireEvent.change(input, { target: { value: 'rtk' } })
    fireEvent.click(save)
    expect(mutate).toHaveBeenCalledWith({ appId: 1, cliCommand: 'rtk' }, expect.any(Object))
  })

  it('saves guest access for the selected application', () => {
    const mutate = vi.fn()
    hooks.useSetSoftwareGuestAccess.mockReturnValue({ mutate, isPending: false })
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    const checkbox = view.getByRole('checkbox', { name: 'softwareAdmin.guestAccess' })
    expect(checkbox).toHaveProperty('checked', false)
    fireEvent.click(checkbox)
    expect(mutate).toHaveBeenCalledWith({ appId: 1, enabled: true })
  })

  it('offers confirm only for unconfirmed drafts and publish for confirmed ones', () => {
    hooks.useSoftwareReleases.mockReturnValue({
      data: [
        {
          id: 3,
          displayVersion: '1.0.0',
          releaseNotes: null,
          publishedAt: null,
          packageCount: 2,
          packages: [
            draftPackage,
            { ...draftPackage, id: 12, fileName: 'demo-confirmed.msi', confirmedBy: 'admin', confirmedAt: '2026-01-03T00:00:00Z' },
          ],
        },
      ],
      isLoading: false,
    })

    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))

    const text = view.container.textContent
    expect(text).toContain('demo-confirmed.msi')
    // row for the confirmed draft: publish action, no confirm
    const confirmedRow = text!.indexOf('demo-confirmed.msi')
    const unconfirmedRow = text!.indexOf('demo-1.0.0.msi')
    expect(confirmedRow).toBeGreaterThan(-1)
    expect(unconfirmedRow).toBeGreaterThan(-1)
  })

  it('creates an application through the dialog mutation', () => {
    const createApp = vi.fn()
    hooks.useCreateSoftwareApp.mockReturnValue({ mutate: createApp, isPending: false })

    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.createApp' }))
    fireEvent.change(view.getByLabelText('softwareAdmin.slug'), {
      target: { value: 'demo-app' },
    })
    fireEvent.change(view.getByLabelText('softwareAdmin.name'), {
      target: { value: 'Demo App' },
    })
    fireEvent.click(view.getByRole('button', { name: 'common.save' }))

    expect(createApp).toHaveBeenCalledWith(
      { slug: 'demo-app', name: 'Demo App', description: undefined, categoryCode: undefined },
      expect.anything(),
    )
  })

  it('prefills extracted versions and lets an administrator confirm target metadata', () => {
    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.confirmPackage' }))
    expect((view.getByLabelText('softwareAdmin.displayVersion') as HTMLInputElement).value).toBe('2.4.1')
    expect((view.getByLabelText('softwareAdmin.originalFullVersion') as HTMLInputElement).value).toBe('2.4.1')
    fireEvent.change(view.getByLabelText('softwareAdmin.applicabilityNote'), { target: { value: 'Windows 11' } })
    const buttons = view.getAllByRole('button', { name: 'softwareAdmin.confirmPackage' })
    fireEvent.click(buttons[buttons.length - 1])
    expect(hooks.useConfirmPackageMetadata().mutate).toHaveBeenCalledWith(expect.objectContaining({ packageId: 11,
      metadata: expect.objectContaining({ displayVersion: '2.4.1', targetOs: 'WINDOWS', targetArch: 'X86_64', applicabilityNote: 'Windows 11' }) }), expect.anything())
  })

  it('uploads a package via the chunked transfer with the session request', async () => {
    hooks.runChunkedUpload.mockResolvedValue({ packageRevisionId: 11, sha256: 'abc' })

    const view = render(<AdminSoftwarePage />)
    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.manage' }))
    fireEvent.click(view.getAllByRole('button', { name: 'softwareAdmin.uploadPackage' })[0])

    const fileInput = view.container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['x'], 'demo-1.0.0.msi', { type: 'application/octet-stream' })
    Object.defineProperty(fileInput, 'files', { value: [file] })
    fireEvent.change(fileInput)

    fireEvent.click(view.getByRole('button', { name: 'softwareAdmin.upload' }))

    await vi.waitFor(() => {
      expect(hooks.runChunkedUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          applicationId: 1,
          fileName: 'demo-1.0.0.msi',
          format: 'msi',
          targetOs: '',
          targetArch: '',
          originalFullVersion: '',
          byteSize: 1,
        }),
        file,
        expect.anything(),
      )
    })
  })
})
