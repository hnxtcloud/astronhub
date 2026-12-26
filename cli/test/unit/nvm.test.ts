import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unixNvm, useNvm, windowsNvm } from '../../src/astronhub/nvm'

function windowsFixture(versions = ['22.14.0'], fail?: 'use' | 'install') {
  const calls: string[][] = []
  const home = 'C:\\NVM Home'
  const symlink = 'C:\\Program Files\\nodejs'
  let current = versions[0]
  const nvm = windowsNvm(home, symlink, async (file, args, env) => {
    expect(file).toBe(join(home, 'nvm.exe'))
    expect(env).toEqual({ NVM_HOME: home, NVM_SYMLINK: symlink })
    if (args[0] === 'list') {
      return { code: 0, output: versions.map(v => v === current
        ? `  * ${v} (Currently using 64-bit executable)` : `    ${v}`).join('\r\n') }
    }
    calls.push(args)
    if (args[0] === fail) return { code: 0, output: 'Failed' }
    if (args[0] === 'install') versions.push(args[1] === '24' ? '24.19.0' : args[1]!)
    if (args[0] === 'use') current = args[1]
    return { code: 0, output: '' }
  })
  return { calls, nvm }
}

describe('existing nvm installations', () => {
  test('uses the highest local patch for a major, preserves Node 22, and is idempotent', async () => {
    const { nvm, calls } = windowsFixture(['22.14.0', '24.9.0', '24.19.0', '25.0.0'])
    expect(await useNvm(nvm, '24', { dryRun: true, yes: true }, 'nvm')).toMatchObject({
      currentVersion: '22.14.0', version: '24.19.0', requiresInstall: false, requiresConfirmation: true, changed: false
    })
    await expect(useNvm(nvm, '24', {}, 'nvm')).rejects.toThrow('--yes')
    expect(calls).toEqual([])
    expect(await useNvm(nvm, '24', { yes: true }, 'nvm')).toMatchObject({ changed: true, version: '24.19.0' })
    expect((await useNvm(nvm, 'v24.19.0', {}, 'nvm')).changed).toBe(false)
    expect(calls).toEqual([['use', '24.19.0']])
    expect((await nvm.list()).versions).toContain('22.14.0')
  })

  test('a catalog switch honors the exact version and cannot implicitly authorize a mirror download', async () => {
    const { nvm, calls } = windowsFixture(['22.14.0', '24.9.0', '24.19.0'])
    await expect(useNvm(nvm, '24.18.0', { yes: true }, 'catalog')).rejects.toMatchObject({
      details: { next: 'xthub nvm use 24.18.0 --yes' }
    })
    expect(calls).toEqual([])
    expect((await useNvm(nvm, '24.9.0', { yes: true }, 'catalog')).changed).toBe(true)
    expect(calls).toEqual([['use', '24.9.0']])
  })

  test('installs a missing major through nvm only on explicit confirmation and verifies both steps', async () => {
    const { nvm, calls } = windowsFixture()
    expect(await useNvm(nvm, '24', { dryRun: true }, 'nvm')).toMatchObject({ requiresInstall: true, changed: false })
    await expect(useNvm(nvm, '24', {}, 'nvm')).rejects.toThrow('mirror')
    expect(calls).toEqual([])
    expect(await useNvm(nvm, '24', { yes: true }, 'nvm')).toMatchObject({ version: '24.19.0', changed: true })
    expect(calls).toEqual([['install', '24'], ['use', '24.19.0']])
    for (const failure of ['install', 'use'] as const) {
      const broken = windowsFixture(undefined, failure)
      await expect(useNvm(broken.nvm, '24', { yes: true }, 'nvm')).rejects.toThrow(/did not install|Cannot verify/)
      expect(broken.calls.at(-1)?.[0]).toBe(failure)
    }
  })

  test('rejects invalid versions before invoking nvm and stops on unreadable state', async () => {
    const nvm = windowsNvm('home', 'link', async () => ({ code: 0, output: 'configuration error' }))
    for (const input of ['--latest', '24.0', '24.1.0;echo bad', '24.01.0', '24 || 22', 'latest', '../../24']) {
      await expect(useNvm(nvm, input, { yes: true }, 'nvm')).rejects.toThrow('major or exact')
    }
    await expect(useNvm(nvm, '24', { yes: true }, 'nvm')).rejects.toThrow('Cannot read')
  })

  test('nvm-sh changes the new-shell default and tells the current shell what to run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xthub nvm-'))
    try {
      const bin = (version: string) => join(dir, 'versions', 'node', 'v' + version, 'bin')
      for (const version of ['22.14.0', '24.19.0']) {
        await mkdir(bin(version), { recursive: true })
        await writeFile(join(bin(version), 'node'), '')
      }
      await mkdir(join(dir, 'alias'))
      let changes = 0
      const nvm = unixNvm(dir, bin('22.14.0'), async (file, args, env) => {
        expect(file).toBe('/bin/bash')
        expect(args.slice(0, 3)).toEqual(['--noprofile', '--norc', '-c'])
        expect(args[3]).toContain('nvm alias default "$1"')
        expect(args.at(-1)).toBe('24.19.0')
        expect(env?.NVM_DIR).toBe(dir)
        changes++
        await writeFile(join(dir, 'alias', 'default'), '24.19.0\n')
        return { code: 0, output: '' }
      })
      expect(await useNvm(nvm, '24', { yes: true }, 'nvm')).toMatchObject({
        scope: 'new-shells', currentVersion: '22.14.0', changed: true, next: 'nvm use 24.19.0'
      })
      expect(await useNvm(nvm, '24', { yes: true }, 'nvm')).toMatchObject({ changed: false, next: 'nvm use 24.19.0' })
      expect(changes).toBe(1)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
