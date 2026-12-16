import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { pack } from 'tar-stream'
import pkg from '../../astronhub/package.json'
import { astronhubHarness } from '../helpers/astronhub'

const { run, temporaryProject, cleanup } = astronhubHarness()

test('checks once, respects site paths, does not downgrade and refuses unverifiable updates', async () => {
  const fixture = await temporaryProject()
  const requests: string[] = []
  let metadata: object = { version: '40.0.0' }
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', fetch(request) {
      requests.push(new URL(request.url).pathname)
      expect(request.headers.has('authorization')).toBe(false)
      return request.url.endsWith('latest.json') ? Response.json(metadata) : new Response('bad')
    }
  })
  cleanup.push(() => server.stop(true))
  const site = new URL('/hub/', server.url).href
  const invoke = (...args: string[]) => run(['self-update', '--registry', site, '--json', ...args], fixture, {
    ASTRONHUB_CLI_NPM_REGISTRY: new URL('/private/', server.url).href, ASTRONHUB_CLI_NPM_TOKEN: 'fixture-token',
  })
  expect((await invoke('check')).code).toBe(5)
  const preview = await invoke('--check')
  expect(preview.stderr).toBe('')
  expect(JSON.parse(preview.stdout)).toMatchObject({ updateAvailable: true, changed: false, latestVersion: '40.0.0' })
  expect(requests).toEqual(['/hub/registry/cli/xthub-cli/latest.json'])
  expect((await invoke()).code).toBe(6)
  metadata = { version: '0.0.1' }
  expect(JSON.parse((await invoke()).stdout)).toMatchObject({ updateAvailable: false, changed: false })
  expect(requests).toHaveLength(3)
  metadata = { version: '40.0.0', byteSize: 3, sha256: 'a'.repeat(64) }
  expect((await invoke()).stderr).toContain('integrity check failed')
  expect(requests.at(-1)).toBe('/hub/registry/cli/xthub-cli-40.0.0.tgz')
  metadata = { version: 'not-a-version' }
  expect((await invoke('--dry-run')).code).toBe(6)
}, 30000)

test('private npm updates keep credentials inside the configured prefix and verify the package identity', async () => {
  const fixture = await temporaryProject()
  const tar = pack()
  const stream = buffer(tar)
  tar.entry({ name: 'package/package.json' }, JSON.stringify({ ...pkg, name: 'other', version: '40.0.0' }))
  tar.finalize()
  const bytes = gzipSync(await stream)
  const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64')
  const requests: string[] = []
  let tarball = '/outside/package.tgz'
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', fetch(request) {
      const path = new URL(request.url).pathname
      requests.push(path)
      if (request.headers.get('authorization') !== 'Bearer fixture-token') return new Response(null, { status: 401 })
      if (path === '/private/xthub-cli/latest') return Response.json({ version: '40.0.0', dist: { integrity, tarball } })
      return new Response(new Uint8Array(bytes))
    }
  })
  cleanup.push(() => server.stop(true))
  const invoke = () => run(['self-update', '--json'], fixture, {
    ASTRONHUB_CLI_NPM_REGISTRY: new URL('/private/', server.url).href, ASTRONHUB_CLI_NPM_TOKEN: 'fixture-token',
  })
  const rejected = await invoke()
  expect(rejected.code).toBe(6)
  expect(rejected.stderr).not.toContain('fixture-token')
  expect(requests).toEqual(['/private/xthub-cli/latest'])
  tarball = '/private/package.tgz'
  expect((await invoke()).stderr).toContain('Unexpected CLI package identity')
  expect(requests.at(-1)).toBe(tarball)
}, 30000)

test('updates an isolated global installation with real offline npm and preserves configuration', async () => {
  const fixture = await temporaryProject()
  const prefix = join(fixture.root, 'global prefix')
  const installed = join(prefix, process.platform === 'win32' ? '' : 'lib', 'node_modules', pkg.name)
  const entry = join(installed, 'bin', 'xthub.mjs')
  await mkdir(join(installed, 'bin'), { recursive: true })
  const build = await Bun.build({
    entrypoints: [fileURLToPath(new URL('../../src/astronhub.ts', import.meta.url))],
    target: 'node', format: 'esm', define: { ASTRONHUB_VERSION: JSON.stringify(pkg.version) },
  })
  expect(build.success).toBe(true)
  await writeFile(entry, await build.outputs[0]!.text())
  await writeFile(join(installed, 'package.json'), JSON.stringify(pkg))
  const version = '40.0.0'
  const tar = pack()
  const stream = buffer(tar)
  tar.entry({ name: 'package/package.json' }, JSON.stringify({ ...pkg, version }))
  tar.entry({ name: 'package/bin/xthub.mjs', mode: 0o755 }, '#!/usr/bin/env node\nconsole.log("40.0.0")\n')
  tar.finalize()
  const bytes = gzipSync(await stream)
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1', fetch(request) {
      if (request.url.endsWith('/latest.json')) return Response.json({
        version, sha256: createHash('sha256').update(bytes).digest('hex'), byteSize: bytes.length,
      })
      return new Response(new Uint8Array(bytes))
    }
  })
  cleanup.push(() => server.stop(true))
  const config = JSON.stringify({ skillRegistry: server.url.href })
  await writeFile(join(fixture.home, 'config.json'), config)
  const child = Bun.spawn(['node', entry, 'self-update', '--json'], {
    cwd: fixture.cwd, stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, ASTRONHUB_HOME: fixture.home, ASTRONHUB_SKILL_REGISTRY: '', ASTRONHUB_CLI_NPM_REGISTRY: '',
      npm_config_prefix: prefix, npm_config_cache: join(fixture.root, 'cache'), NO_PROXY: '127.0.0.1' },
  })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  expect(stderr).toBe('')
  expect(code).toBe(0)
  expect(JSON.parse(stdout)).toMatchObject({ changed: true, installedVersion: version })
  expect((await readFile(entry, 'utf8'))).toContain('40.0.0')
  expect(await readFile(join(fixture.home, 'config.json'), 'utf8')).toBe(config)
}, 60000)
