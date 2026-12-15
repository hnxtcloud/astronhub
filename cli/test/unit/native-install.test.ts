import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyNative, installerFor, installDmg, nativeStatus, preflightNative } from '../../src/astronhub/installer'
import { checked, runNative, type Command } from '../../src/astronhub/native-command'
import { identifyNative, installNative, probeNative, removeNative, sameProduct, validateNative } from '../../src/astronhub/native-package'

const scratch: string[] = []
async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'astronhub-adapter-'))
  scratch.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of scratch.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
})
const msi = {
  format: 'MSI' as const, id: '{E55A81B1-2936-46EC-88B9-19BECD54ED76}', version: '1.0.0',
  family: '{CF882BA2-1FBF-45DF-9D9F-030A23F2EFE3}'
}

describe('system package adapters', () => {
  test('rejects ambiguous EXEs, cross-platform installers, invalid identifiers and mismatched products', () => {
    expect(() => installerFor('EXE', {}, undefined, 'win32')).toThrow('product-key')
    expect(() => installerFor('EXE', { installer: 'nsis' }, undefined, 'win32')).toThrow()
    expect(installerFor('EXE', { installer: 'portable' }, undefined, 'win32')).toBe('portable')
    expect(installerFor('EXE', { installer: 'inno', productKey: 'abc_is1' }, undefined, 'win32')).toBe('inno')
    expect(() => installerFor('RPM', {}, undefined, 'win32')).toThrow('Unsupported')
    expect(() => validateNative({ format: 'DEB', id: '--bad', version: '1', arch: 'amd64' })).toThrow()
    expect(() => validateNative({ ...msi, id: 'bad' })).toThrow()
    expect(() => validateNative({ format: 'EXE', installer: 'nsis', id: '../other', version: '1' })).toThrow()
    expect(sameProduct(msi, { ...msi, id: msi.family })).toBe(true)
    expect(sameProduct(msi, { ...msi, id: msi.family, family: msi.id })).toBe(false)
  })

  test('Windows Installer checks actual state and records reboot requests without a shell', async () => {
    let installed = false
    const calls: string[][] = []
    const command: Command = async (file, args, params) => {
      if (file.endsWith('powershell.exe')) {
        expect(params?.PRODUCT_ID).toBe(msi.id)
        return { code: 0, output: installed ? JSON.stringify({ version: msi.version }) : '' }
      }
      calls.push(args)
      installed = args[0] === '/i'
      return { code: installed ? 3010 : 0, output: '' }
    }
    await preflightNative(msi, undefined, command)
    const file = 'C:\\example folder\\setup.msi'
    expect((await applyNative(msi, file, undefined, command)).rebootRequired).toBe(true)
    await expect(preflightNative(msi, undefined, command)).rejects.toThrow('outside')
    await expect(removeNative({ ...msi, version: '9' }, undefined, command)).rejects.toThrow('changed')
    await removeNative(msi, undefined, command)
    expect(calls).toEqual([['/i', file, '/qn', '/norestart'], ['/x', msi.id, '/qn', '/norestart']])
    await expect(applyNative(msi, file, undefined, async () => ({ code: 0, output: '' }))).rejects.toThrow('verified')
  })

  test('interactive MSI shows the wizard, waits for verification and reports reboot or cancellation', async () => {
    const path = 'C:\\example folder\\setup.msi'
    let exit = 3010
    let probes = 0
    const command: Command = async (program, args, params, showWindow) => {
      if (program.endsWith('powershell.exe')) {
        expect(showWindow).toBeFalsy()
        expect(params?.PRODUCT_ID).toBe(msi.id)
        probes++
        return { code: 0, output: JSON.stringify({ version: msi.version }) }
      }
      expect(showWindow).toBe(true)
      expect(program.endsWith('msiexec.exe')).toBe(true)
      expect(args).toEqual(['/i', path, '/qf', '/norestart'])
      return { code: exit, output: '' }
    }
    expect((await applyNative(msi, path, undefined, command, true)).rebootRequired).toBe(true)
    exit = 1602
    await expect(applyNative(msi, path, undefined, command, true)).rejects.toMatchObject({
      details: { cancelled: true, nativeExitCode: 1602 }
    })
    exit = 1603
    await expect(applyNative(msi, path, undefined, command, true)).rejects.toThrow('Windows Installer failed')
    expect(probes).toBe(1)
  })

  for (const installer of ['nsis', 'inno'] as const) {
    test(`${installer} separates quiet and interactive installation and detects cancellation`, async () => {
      const pkg = { format: 'EXE' as const, installer, id: 'fixture', version: '1' }
      const path = 'C:\\example folder\\setup.exe'
      const calls: unknown[] = []
      let code = 0
      const command: Command = async (file, args, _params, showWindow) => {
        calls.push([file, args, Boolean(showWindow)])
        return { code, output: '' }
      }
      await installNative(pkg, path, command)
      await installNative(pkg, path, command, true)
      expect(calls).toEqual([
        [path, installer === 'nsis' ? ['/S'] : ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'], false],
        [path, installer === 'nsis' ? [] : ['/NORESTART'], true]
      ])
      for (code of installer === 'nsis' ? [1] : [2, 5]) {
        await expect(installNative(pkg, path, command, true)).rejects.toMatchObject({
          details: { cancelled: true, nativeExitCode: code }
        })
      }
    })
  }

  test.skipIf(process.platform !== 'win32')('real Windows Installer reads product identity from a metadata-only fixture', async () => {
    const file = join(await temp(), 'metadata.msi')
    const script = [
      "$ErrorActionPreference='Stop'",
      '$installer = New-Object -ComObject WindowsInstaller.Installer',
      '$db = $installer.OpenDatabase($env:PACKAGE_FILE, 3)',
      "$view = $db.OpenView('CREATE TABLE `Property` (`Property` CHAR(72) NOT NULL, `Value` CHAR(0) NOT NULL PRIMARY KEY `Property`)')",
      '$view.Execute()', '$view.Close()',
      ...Object.entries({ ProductCode: msi.id, ProductVersion: msi.version, UpgradeCode: msi.family }).flatMap(([key, value]) => [
        `$view = $db.OpenView("INSERT INTO Property (Property,Value) VALUES ('${key}','${value}')")`,
        '$view.Execute()', '$view.Close()'
      ]),
      '$db.Commit()'
    ].join('\n')
    const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await checked(runNative, shell, ['-NoProfile', '-NonInteractive', '-Command', script], { PACKAGE_FILE: file })
    expect(await identifyNative(file, 'MSI', '', {})).toEqual(msi)
    expect(await probeNative(msi)).toBeUndefined()
    expect(await probeNative({ format: 'EXE', id: 'AstronHubMissingFixture', version: '1', installer: 'inno' })).toBeUndefined()
  }, 20000)

  test('RPM validates identity before update and confirms removal', async () => {
    let present = false
    const command: Command = async (file, args) => {
      expect(file).toBe('/usr/bin/rpm')
      if (args[0] === '-U') present = true
      if (args[0] === '-e') present = false
      if (args[0] === '-q' && !present) return { code: 1, output: 'package fixture.noarch is not installed' }
      return { code: 0, output: 'fixture\t0:1.0-3\tnoarch' }
    }
    const pkg = await identifyNative('/tmp/fixture.rpm', 'RPM', '', {}, command)
    await preflightNative(pkg, undefined, command)
    await applyNative(pkg, '/tmp/fixture.rpm', undefined, command)
    expect(await nativeStatus({ native: pkg }, command)).toBe('ok')
    await expect(preflightNative({ ...pkg, id: 'another' }, { native: pkg }, command)).rejects.toThrow('identity')
    await removeNative(pkg, undefined, command)
    expect(await nativeStatus({ native: pkg }, command)).toBe('missing')
  })

  test('DMG assessment failure always detaches the read-only image', async () => {
    const directory = await temp()
    const calls: string[] = []
    const command: Command = async (program, args) => {
      calls.push(program + ' ' + args[0])
      if (args[0] === 'attach') {
        expect(args).toContain('-readonly')
        await mkdir(join(args.at(-1)!, 'Test.app'), { recursive: true })
      }
      return { code: program.endsWith('spctl') ? 1 : 0, output: '' }
    }
    await expect(installDmg(join(directory, 'stage', 'demo.dmg'), join(directory, 'app'), command)).rejects.toThrow('spctl')
    expect(calls.at(-1)).toBe('/usr/bin/hdiutil detach')
  })
})
