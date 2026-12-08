import { describe, expect, it } from 'vitest'
import { softwarePackagePrefill } from './software-package-prefill'

describe('installer filename defaults', () => {
  it('fills every required field from a versioned Windows installer', () => {
    expect(softwarePackagePrefill('Desk Tools-v2.3.1-windows-x64.msi')).toEqual({
      name: 'Desk Tools', slug: 'desk-tools', version: '2.3.1',
      format: 'msi', targetOs: 'windows', targetArch: 'x86_64',
    })
  })

  it('recognizes compressed archives and distribution-independent packages', () => {
    expect(softwarePackagePrefill('widget_1.7.2_linux_aarch64.tar.xz')).toMatchObject({
      version: '1.7.2', format: 'tar_xz', targetOs: 'linux', targetArch: 'arm64',
    })
    expect(softwarePackagePrefill('widget-1.7.2.noarch.rpm').targetArch).toBe('noarch')
  })

  it('does not invent an architecture or operating system for ambiguous archives', () => {
    const result = softwarePackagePrefill('widget-1.2.3-windows-linux-x64-arm64.zip')
    expect(result).toMatchObject({ format: 'zip', version: '1.2.3' })
    expect(result.targetOs).toBeUndefined()
    expect(result.targetArch).toBeUndefined()
  })
})
