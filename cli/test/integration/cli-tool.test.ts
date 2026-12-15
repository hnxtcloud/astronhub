import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()

test('portable CLI activation, verification, replacement and removal are scoped to the requesting site', async () => {
  const fixture = await temporaryProject()
  const bin = join(fixture.home, '.astronhub', 'bin')
  await mkdir(bin, { recursive: true })
  const name = process.platform === 'win32' ? 'xtfixture.exe' : 'xtfixture'
  const command = join(bin, name)
  let version = 1
  let cliCommand: string | null = 'xtfixture'
  let corrupt = false
  let missing = false
  let downloads = 0
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(req) {
      const pathname = new URL(req.url).pathname
      const auth = req.headers.get('Authorization') === 'Bearer sk_test'
      const data = (data: unknown) => Response.json({ code: 0, data })
      const bytes = zipSync({ [missing ? 'other' : 'bin/' + name]: [strToU8('release-' + version), { os: 3, attrs: 0o100755 << 16 }] },
        { mtime: new Date('2025-01-01') })
      const pkg = { id: version, status: 'PUBLISHED', targetArch: 'NOARCH', format: 'ZIP',
        targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX',
        byteSize: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
      if (pathname === '/hub/api/v1/software/apps/demo') return data({
        slug: 'demo', status: 'PUBLISHED', cliCommand, releases: [{ displayVersion: version + '.0.0',
          packages: [pkg, { ...pkg, id: 33, format: 'MSI' }] }],
      })
      if (auth && req.method === 'POST' && pathname === `/hub/api/v1/software/packages/${version}/download-sessions`) {
        return data({ sessionId: 'owned' })
      }
      if (pathname === (auth ? '/hub/api/v1/software/downloads/owned' : `/hub/api/v1/software/packages/${version}/download`)) {
        downloads++
        return new Response(corrupt ? new Uint8Array(bytes.length) : new Uint8Array(bytes))
      }
      return new Response(null, { status: 404 })
    }
  })
  cleanup.push(() => server.stop(true))
  // Keep the isolated command directory on PATH. No registry/profile writes.
  const env = { PATH: [bin, dirname(process.execPath), process.env.PATH].join(delimiter), ASTRONHUB_TOKEN: '' }
  const invoke = (action: string, ...flags: string[]) =>
    run([action, 'tool:demo', '--registry', server.url + 'hub/', '--json', '--quiet', ...flags], fixture, env)
  async function ok(action: string, ...flags: string[]) {
    const result = await invoke(action, ...flags)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    return JSON.parse(result.stdout)
  }
  expect(await ok('install', '--dry-run')).toMatchObject({ command: 'xtfixture', changed: false })
  for (cliCommand of [null, '../bad', 'xthub']) expect((await invoke('install')).code).toBe(6)
  cliCommand = 'xtfixture'
  expect((await invoke('install', '--package-id', '33')).code).toBe(6)
  expect(downloads).toBe(0)
  await writeFile(command, 'external')
  expect((await invoke('install')).code).toBe(6)
  expect(await readFile(command, 'utf8')).toBe('external')
  await rm(command)
  expect(await ok('install', '--package-id', '1')).toMatchObject({ commandPath: command, changed: true, restartShell: false })
  expect(await readFile(command, 'utf8')).toBe('release-1')
  expect((await ok('install')).changed).toBe(false)
  await rm(command)
  await ok('repair')
  expect(await readFile(command, 'utf8')).toBe('release-1')
  version++
  env.ASTRONHUB_TOKEN = 'sk_test'
  corrupt = true
  expect((await invoke('update')).code).toBe(6)
  corrupt = false
  missing = true
  expect((await invoke('update')).code).toBe(6)
  expect(await readFile(command, 'utf8')).toBe('release-1')
  missing = false
  await ok('update')
  expect(await readFile(command, 'utf8')).toBe('release-2')
  await ok('uninstall')
  expect(await Bun.file(command).exists()).toBe(false)
}, 90000)
