// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { softwareUpdates, type UpdateRelease } from '@/api/software-updates'
import type { SoftwarePackage } from '@/api/types'
import { UpdateArtifacts } from './update-artifacts'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/api/software-updates', () => ({ softwareUpdates: { link: vi.fn(), upload: vi.fn() } }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

const snapshot: UpdateRelease = {
  id: 7, applicationId: 1, catalogReleaseId: 2, machineVersion: '1.4.3', tag: 'v1.4.3',
  targetOs: 'WINDOWS', targetArch: 'X86_64', channel: 'stable', variant: 'default',
  protocol: 'ELECTRON', piVersion: '', status: 'DRAFT', releaseNotes: '', publishedAt: '', assets: [],
}
const pkg: SoftwarePackage = {
  id: 9, revisionNo: 1, status: 'PUBLISHED', targetOs: 'WINDOWS', targetArch: 'X86_64',
  format: 'EXE', installer: null, productKey: null, supportedModes: ['download-only'], originalFullVersion: '1.4.3', fileName: 'setup.exe', byteSize: 3,
  sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  confirmedBy: 'admin', targetDistro: null, applicabilityNote: null, confirmedAt: null, publishedAt: null,
}

function setup(packages: SoftwarePackage[] = [pkg]) {
  render(<UpdateArtifacts snapshot={snapshot} packages={packages} pending={false} run={operation => void operation()} />)
}
function choose(...files: File[]) {
  fireEvent.change(screen.getByLabelText('softwareUpdates.files'), { target: { files } })
}
function field(name: string) {
  return screen.getByLabelText('softwareUpdates.' + name) as HTMLInputElement
}

it('filters by protocol and target, auto-selects the sole match, and keeps manual paths separate', () => {
  setup([pkg, { ...pkg, id: 10, format: 'ZIP' }, { ...pkg, id: 11, targetArch: 'ARM64' }, { ...pkg, id: 12, confirmedBy: null }])
  expect(field('installer').value).toBe('9')
  expect(field('path').value).toBe('setup.exe')
  fireEvent.change(field('uploadPath'), { target: { value: 'elsewhere/latest.yml' } })
  expect(field('path').value).toBe('setup.exe')
  fireEvent.change(field('path'), { target: { value: 'dist/setup.exe' } })
  expect(field('uploadPath').value).toBe('elsewhere/latest.yml')
})

it('links the matching published bytes after explicit NSIS confirmation and uploads each companion with its own role', async () => {
  setup([pkg, { ...pkg, id: 10, sha256: 'different' }])
  expect(field('installer').value).toBe('')
  const yaml = new File(['version: 1.4.3\nfiles:\n  - url: win/App%20Setup.exe'], 'latest.yml')
  const map = new File(['map'], 'App Setup.exe.blockmap')
  fireEvent.change(field('uploadPath'), { target: { value: 'dist' } })
  choose(new File(['abc'], 'App Setup.exe'), yaml, map)
  const button = await screen.findByRole('button', { name: 'softwareUpdates.linkAndUpload' }) as HTMLButtonElement
  expect(field('installer').value).toBe('9')
  expect(field('path').value).toBe('dist/win/App Setup.exe')
  expect(button.disabled).toBe(true)
  fireEvent.click(field('confirmNsis'))
  fireEvent.click(button)
  await waitFor(() => expect(softwareUpdates.upload).toHaveBeenCalledTimes(2))
  expect(softwareUpdates.link).toHaveBeenCalledWith(7, 9, 'dist/win/App Setup.exe', 'NSIS')
  expect(softwareUpdates.upload).toHaveBeenCalledWith(7, 'dist/latest.yml', 'METADATA', yaml)
  expect(softwareUpdates.upload).toHaveBeenCalledWith(7, 'dist/win/App Setup.exe.blockmap', 'BLOCKMAP', map)
  expect(field('confirmNsis').checked).toBe(false)
})

it('rejects an installer with the same name and size but different bytes', async () => {
  setup()
  choose(new File(['def'], 'setup.exe'))
  await screen.findByText('softwareUpdates.digestMismatch')
  expect(softwareUpdates.link).not.toHaveBeenCalled()
  expect(softwareUpdates.upload).not.toHaveBeenCalled()
})

it('explains missing installers and blocks unsafe manifest suggestions', async () => {
  setup([{ ...pkg, status: 'DRAFT' }])
  expect(screen.getByText('softwareUpdates.noMatchingInstaller')).toBeTruthy()
  choose(new File(['version: 1.4.3\nfiles: [{url: ../bad.exe}]'], 'latest.yml'))
  await screen.findByText('softwareUpdates.readArtifactsFailed')
  expect(softwareUpdates.upload).not.toHaveBeenCalled()
})

it('hands a new installer to package management, keeps the selection, and avoids a duplicate draft', async () => {
  const onUploadInstaller = vi.fn()
  const props = { snapshot, pending: false, run: vi.fn(), onUploadInstaller }
  const { rerender } = render(<UpdateArtifacts {...props} packages={[]} />)
  const installer = new File(['abc'], 'setup.exe')
  choose(installer, new File(['map'], 'setup.exe.blockmap'))
  fireEvent.click(await screen.findByText('softwareUpdates.uploadInstaller'))
  expect(onUploadInstaller).toHaveBeenCalledWith(installer)
  rerender(<UpdateArtifacts {...props} packages={[{ ...pkg, status: 'DRAFT' }]} />)
  expect(screen.getByText('softwareUpdates.finishInstaller')).toBeTruthy()
  expect(screen.queryByText('softwareUpdates.uploadInstaller')).toBeNull()
  rerender(<UpdateArtifacts {...props} packages={[pkg]} />)
  expect(field('installer').value).toBe('9')
  expect(field('confirmNsis').checked).toBe(false)
  expect(screen.getByText(/setup.exe.blockmap/)).toBeTruthy()
})

it('retries only unfinished files after a partial upload', async () => {
  const failed = vi.fn()
  render(<UpdateArtifacts snapshot={snapshot} packages={[pkg]} pending={false} run={operation => void operation().catch(failed)} />)
  const first = new File(['map'], 'a.blockmap')
  const second = new File(['signature'], 'b.sig')
  vi.mocked(softwareUpdates.upload).mockImplementationOnce(vi.fn()).mockRejectedValueOnce(new Error('network'))
  fireEvent.change(field('uploadPath'), { target: { value: 'dist' } })
  choose(first, second)
  const upload = screen.getByText('softwareUpdates.upload')
  fireEvent.click(upload)
  await waitFor(() => expect(failed).toHaveBeenCalledOnce())
  fireEvent.click(upload)
  await waitFor(() => expect(softwareUpdates.upload).toHaveBeenCalledTimes(3))
  expect(softwareUpdates.upload).toHaveBeenNthCalledWith(3, 7, 'dist/b.sig', 'SIGNATURE', second)
})
