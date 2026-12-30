import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyNative } from '../../src/astronhub/installer'
import type { Command } from '../../src/astronhub/native-command'
import { elevateMsi, elevateNvm } from '../../src/astronhub/windows-elevation'

const msi = { format: 'MSI' as const, id: '{EE47A50A-7B80-4465-86B2-57CC15378AAD}', version: '24.0.0' }
const path = "C:\\path with 'quotes' & spaces\\node.msi"
const digest = 'd'.repeat(64)

test('only the verified MSI is elevated; the product check runs separately after /qn', async () => {
  let probes = 0
  let exit = 3010
  const command: Command = async (exe, args, env, visible) => {
    expect(exe.endsWith('powershell.exe')).toBe(true)
    expect(visible).toBeFalsy()
    if (env?.PRODUCT_ID) {
      probes++
      return { code: 0, output: JSON.stringify({ version: msi.version }) }
    }
    expect(env).toEqual({ XTHUB_MSI: path, XTHUB_MSI_SHA256: digest })
    const script = args.join(' ')
    expect(script).toContain("Verb = 'runas'")
    expect(script).toContain('/qn /norestart')
    expect(script).not.toContain(path)
    return { code: exit, output: '' }
  }
  const install = () => applyNative(msi, path, undefined, command, false, digest)
  expect(await install()).toMatchObject({ rebootRequired: true })
  exit = 0
  expect(await install()).toMatchObject({ rebootRequired: false })
  exit = 1223
  await expect(install()).rejects.toMatchObject({ details: { code: 'UAC_CANCELLED', cancelled: true } })
  exit = 1602
  await expect(install()).rejects.toMatchObject({ details: { nativeExitCode: 1602, cancelled: true } })
  exit = 1603
  await expect(install()).rejects.toMatchObject({ details: { nativeExitCode: 1603 } })
  expect(probes).toBe(2)
})

test('no arbitrary command line or network installer crosses the elevation boundary', async () => {
  let calls = 0
  const command: Command = async () => { calls++; return { code: 0, output: '' } }
  for (const file of ['test.msi', '\\\\server\\share\\test.msi', 'C:\\x" /i evil.msi', 'C:\\x.exe']) {
    await expect(elevateMsi(file, digest, command)).rejects.toThrow()
  }
  await expect(elevateNvm('C:\\nvm', 'C:\\node', '24.0.0 /q', command)).rejects.toThrow()
  expect(calls).toBe(0)
  await elevateNvm('C:\\nvm', 'C:\\node', '24.0.0', async (_exe, args, env) => {
    expect(env).toEqual({ NVM_HOME: 'C:\\nvm', NVM_SYMLINK: 'C:\\node', XTHUB_NODE_VERSION: '24.0.0' })
    expect(args.join(' ')).toContain("'use ' + $env:XTHUB_NODE_VERSION")
    return { code: 0, output: '' }
  })
})

test.skipIf(process.platform !== 'win32')('real Windows PowerShell rejects changed bytes before requesting UAC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xthub MSI check '))
  try {
    const file = join(dir, "test's file.msi")
    await writeFile(file, 'invalid')
    await expect(elevateMsi(file, digest)).rejects.toMatchObject({ details: { code: 'MSI_INTEGRITY_FAILED' } })
  } finally { await rm(dir, { recursive: true, force: true }) }
}, 15000)
