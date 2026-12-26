import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createZipBlob } from '@/features/publish/folder-zip'
import { extractWindowsExecutableIcon, extractWindowsSoftwareIcon } from './windows-exe-icon'

const PNG_ICON = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
])

function executableWithIcon(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(0x1200)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, 0x5a4d, true)
  view.setUint32(0x3c, 0x80, true)
  view.setUint32(0x80, 0x00004550, true)

  const coff = 0x84
  view.setUint16(coff, 0x14c, true)
  view.setUint16(coff + 2, 1, true)
  view.setUint16(coff + 16, 224, true)

  const optional = 0x98
  view.setUint16(optional, 0x10b, true)
  view.setUint32(optional + 92, 16, true)
  view.setUint32(optional + 112, 0x1000, true)
  view.setUint32(optional + 116, 0x1000, true)

  const section = optional + 224
  bytes.set(new TextEncoder().encode('.rsrc'), section)
  view.setUint32(section + 8, 0x1000, true)
  view.setUint32(section + 12, 0x1000, true)
  view.setUint32(section + 16, 0x1000, true)
  view.setUint32(section + 20, 0x200, true)

  const resource = 0x200
  view.setUint16(resource + 14, 2, true)
  view.setUint32(resource + 16, 14, true)
  view.setUint32(resource + 20, 0x80000020, true)
  view.setUint32(resource + 24, 3, true)
  view.setUint32(resource + 28, 0x80000080, true)

  view.setUint16(resource + 0x20 + 14, 1, true)
  view.setUint32(resource + 0x20 + 16, 1, true)
  view.setUint32(resource + 0x20 + 20, 0x80000040, true)
  view.setUint16(resource + 0x40 + 14, 1, true)
  view.setUint32(resource + 0x40 + 16, 1033, true)
  view.setUint32(resource + 0x40 + 20, 0x60, true)
  view.setUint32(resource + 0x60, 0x1100, true)
  view.setUint32(resource + 0x60 + 4, 22, true)

  view.setUint16(resource + 0x80 + 14, 1, true)
  view.setUint32(resource + 0x80 + 16, 1, true)
  view.setUint32(resource + 0x80 + 20, 0x800000a0, true)
  view.setUint16(resource + 0xa0 + 14, 1, true)
  view.setUint32(resource + 0xa0 + 16, 1033, true)
  view.setUint32(resource + 0xa0 + 20, 0xc0, true)
  view.setUint32(resource + 0xc0, 0x1140, true)
  view.setUint32(resource + 0xc0 + 4, PNG_ICON.length, true)

  view.setUint16(resource + 0x100 + 2, 1, true)
  view.setUint16(resource + 0x100 + 4, 1, true)
  bytes[resource + 0x100 + 6] = 1
  bytes[resource + 0x100 + 7] = 1
  view.setUint16(resource + 0x100 + 10, 1, true)
  view.setUint16(resource + 0x100 + 12, 32, true)
  view.setUint32(resource + 0x100 + 14, PNG_ICON.length, true)
  view.setUint16(resource + 0x100 + 18, 1, true)
  bytes.set(PNG_ICON, resource + 0x140)
  return bytes
}

function zipFile(entries: { path: string; data: Uint8Array }[], name = 'portable.zip') {
  return new File([createZipBlob(entries)], name, { type: 'application/zip' })
}

beforeEach(() => {
  const context = { drawImage: vi.fn() }
  const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (callback: (blob: Blob) => void) => callback(new Blob(['icon'])) }
  vi.stubGlobal('document', { createElement: () => canvas })
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() })))
})

afterEach(() => vi.unstubAllGlobals())

describe('Windows software icon extraction', () => {
  it('extracts an icon directly from an EXE', async () => {
    const icon = await extractWindowsSoftwareIcon(new File([executableWithIcon()], 'Baize.exe'))

    expect(icon?.name).toBe('software-icon.png')
    expect(icon?.type).toBe('image/png')
    expect(icon?.size).toBeGreaterThan(0)
  })

  it('finds the main EXE inside a portable ZIP and ignores helpers without icons', async () => {
    const icon = await extractWindowsSoftwareIcon(zipFile([
      { path: 'Baize-IDE-2.14.0-x64/Uninstall Baize.exe', data: new Uint8Array([1, 2, 3]) },
      { path: 'Baize-IDE-2.14.0-x64/Baize.exe', data: executableWithIcon() },
    ], 'baize2.14.0.zip'))

    expect(icon?.name).toBe('software-icon.png')
  })

  it('returns null for ZIPs without a Windows executable', async () => {
    const icon = await extractWindowsSoftwareIcon(zipFile([{ path: 'README.txt', data: new TextEncoder().encode('portable app') }]))

    expect(icon).toBeNull()
  })

  it('returns null for corrupt ZIPs and does not treat them as EXEs', async () => {
    const corrupt = new File(['not a zip'], 'portable.zip')
    const archive = new File([executableWithIcon()], 'portable.zip')

    await expect(extractWindowsSoftwareIcon(corrupt)).resolves.toBeNull()
    await expect(extractWindowsSoftwareIcon(archive)).resolves.toBeNull()
    await expect(extractWindowsExecutableIcon(archive)).resolves.toBeNull()
  })
})
