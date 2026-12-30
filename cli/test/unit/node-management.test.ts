import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { checkWindowsNvm, configureNodeMirror, useNvm, windowsNvm } from '../../src/astronhub/nvm'
import { inspectNode } from '../../src/astronhub/node-environment'
import { nodeManagement, selectNodePackage } from '../../src/astronhub/node-management'

describe('node environment management', () => {
  let root: string
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'node management-')) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })
  const bin = process.platform === 'win32' ? 'node.exe' : 'node'
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

  test('doctor finds overlapping PATH entries and probes npm through node, without running npm.cmd', async () => {
    const other = join(root, 'old')
    await mkdir(other)
    for (const file of [join(root, bin), join(root, npm), join(other, bin)]) await writeFile(file, '')
    const path = [root, root, other].join(delimiter)
    const inspect = () => inspectNode(path, async (file, args) => {
      expect(file.toLowerCase()).toBe(join(root, bin).toLowerCase())
      expect(args.at(-1)).toBe('--version')
      if (args.length === 2) expect(args[0]).toEndWith(process.platform === 'win32' ? 'npm-cli.js' : 'npm')
      return { code: 0, output: args.length === 2 ? '11.0.1' : 'v25.0.0' }
    }, async () => undefined)
    expect(await nodeManagement('doctor', undefined, {}, inspect)).toMatchObject({
      changed: false, node: { version: '25.0.0' }, npm: { version: '11.0.1' }, issues: ['MULTIPLE_NODE_PATHS']
    })
    for (const action of ['setup', 'repair']) {
      expect(await nodeManagement(action, undefined, { yes: true }, inspect)).toMatchObject({ changed: false, version: '25.0.0' })
    }
  })

  test('nvm-windows mirror changes require confirmation and are verified from settings', async () => {
    const path = join(root, 'settings.txt')
    await writeFile(path, 'root: test\r\nnode_mirror: none\r\n')
    const target = 'https://mirror.example.org/node/'
    const run = (yes: boolean, dryRun: boolean) => configureNodeMirror(root, 'link', target, { yes, dryRun }, async (_, args) => {
      expect(args).toEqual(['node_mirror', target])
      await writeFile(path, 'node_mirror: ' + target)
      return { code: 0, output: '' }
    })
    expect(await run(false, true)).toMatchObject({ previous: null, changed: false })
    await expect(run(false, false)).rejects.toThrow('--yes')
    expect(await run(true, false)).toMatchObject({ mirror: target, changed: true })
    expect(await run(true, false)).toMatchObject({ changed: false })
  })

  test('an occupied link and an old terminal-only binary are rejected before launching nvm', async () => {
    const link = join(root, 'nodejs')
    const exe = join(root, 'nvm.exe')
    await writeFile(exe, 'x'.repeat(65530) + 'NVM for Windows should be run from a terminal such as CMD or PowerShell.')
    await expect(checkWindowsNvm(exe, link)).rejects.toMatchObject({ details: { code: 'NVM_TERMINAL_ONLY' } })
    await mkdir(link)
    await expect(checkWindowsNvm(exe, link)).rejects.toMatchObject({ details: { code: 'NVM_LINK_OCCUPIED' } })
    const inspect = () => inspectNode('', undefined, async () => { await checkWindowsNvm(exe, link); return undefined })
    for (const action of ['setup', 'use', 'repair']) {
      await expect(nodeManagement(action, '24', { yes: true }, inspect)).rejects.toMatchObject({ details: { code: 'NVM_LINK_OCCUPIED' } })
    }
  })

  test('only the final exact nvm switch can ask for UAC, and cancellation is not retried', async () => {
    const calls: string[] = []
    let installed = false
    let switched = false
    let cancel = true
    const nvm = windowsNvm('C:\\NVM Home', 'C:\\Node Link', async (file, args, env) => {
      if (args[0] === 'list') return { code: 0, output: (switched ? '' : '* ') + '18.6.0' +
        (installed ? '\n' + (switched ? '* ' : '') + '24.20.1' : '') }
      if (args[0] === 'install') {
        expect(args[1]).toBe('24')
        expect(file).toEndWith('nvm.exe')
        installed = true
        calls.push('install')
        return { code: 0, output: '' }
      }
      expect(file).toEndWith('powershell.exe')
      expect(env?.XTHUB_NODE_VERSION).toBe('24.20.1')
      calls.push('uac')
      switched = !cancel
      return { code: cancel ? 1223 : 0, output: '' }
    })
    const options = { yes: true, elevate: true }
    expect(await useNvm(nvm, '24', { ...options, dryRun: true }, 'nvm')).toMatchObject({ changed: false, elevate: true })
    await expect(useNvm(nvm, '24', { elevate: true }, 'nvm')).rejects.toThrow('--yes')
    await expect(useNvm(nvm, '24', { ...options, nonInteractive: true }, 'nvm')).rejects.toThrow('interactive')
    expect(calls).toHaveLength(0)
    await expect(useNvm(nvm, '24', options, 'nvm')).rejects.toMatchObject({ details: { code: 'UAC_CANCELLED' } })
    expect(calls).toEqual(['install', 'uac'])
    cancel = false
    expect(await useNvm(nvm, '24', options, 'nvm')).toMatchObject({ changed: true, version: '24.20.1' })
    expect(await useNvm(nvm, '24', options, 'nvm')).toMatchObject({ changed: false, elevate: false })
    expect(calls).toEqual(['install', 'uac', 'uac'])
  })

  test('an older Node first on PATH blocks switching, and verification catches unusable npm', async () => {
    const link = join(root, 'link')
    await mkdir(link)
    for (const file of [join(root, bin), join(link, bin), join(link, npm)]) await writeFile(file, '')
    const nvm = windowsNvm(root, link, async () => ({ code: 0, output: '* 24.20.1' }))
    const inspect = (path: string) => inspectNode(path,
      async (_, args) => ({ code: args.length === 2 ? 1 : 0, output: 'v24.20.1' }), async () => nvm)
    const shadowed = () => inspect([root, link].join(delimiter))
    await expect(nodeManagement('use', '24', { yes: true }, shadowed))
      .rejects.toMatchObject({ details: { code: 'NVM_PATH_SHADOWED' } })
    await expect(nodeManagement('setup', '24', { yes: true }, () => inspect(link)))
      .rejects.toMatchObject({ details: { code: 'NODE_VERIFICATION_FAILED', changed: false } })
  })

  test('MSI uses the published full version under a major label, portable requests only match archives', () => {
    const pkg = { id: 1, format: 'MSI', sha256: '1'.repeat(64), byteSize: 50, originalFullVersion: '24.20.1',
      status: 'PUBLISHED', targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : process.platform.toUpperCase(),
      targetArch: 'NOARCH' }
    const site = { slug: 'node', status: 'PUBLISHED', releases: [
      { displayVersion: '24', packages: [pkg] },
      { displayVersion: '24.20.1', packages: [{ ...pkg, id: 2, format: 'ZIP' }] }
    ] }
    for (const version of ['24', '24.20.1']) {
      expect(selectNodePackage(site, version, {})).toMatchObject({
        resource: { version: '24' }, pkg: { packageId: 1, fullVersion: '24.20.1' }
      })
      expect(selectNodePackage(site, version, { portable: true }).pkg.packageId).toBe(2)
    }
    expect(() => selectNodePackage(site, '24.19.0', {})).toThrow('MSI')
    expect(() => selectNodePackage(site, '24', { packageId: 2 })).toThrow('compatible')
  })
})
