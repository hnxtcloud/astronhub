import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { astronhubHarness } from '../helpers/astronhub'
import { gzipSync } from 'node:zlib'
import { zipSync, strToU8 } from 'fflate'
import { startFakeRegistry } from '../helpers/fake-registry'
import { detectManager } from '../../src/astronhub/node-install'
import { unpackSoftware } from '../../src/astronhub/software-archive'
import { startRegistryProxy } from '../../src/astronhub/registry-proxy'

const { run, cleanup, temporaryProject } = astronhubHarness()

/** Build a small real npm tarball without invoking a package manager or the network. */
function tarball(pkg: Record<string, unknown>) {
  const files = { 'package/package.json': JSON.stringify(pkg), 'package/index.js': 'module.exports = 42\n' }
  const blocks: Buffer[] = []
  for (const [path, text] of Object.entries(files)) {
    const bytes = Buffer.from(text)
    const header = Buffer.alloc(512)
    header.write(path)
    header.write('0000644\0', 100)
    header.write('0000000\0', 108)
    header.write('0000000\0', 116)
    header.write(`${bytes.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write('00000000000\0', 136)
    header.fill(32, 148, 156)
    header.write('0', 156)
    header.write('ustar\0', 257)
    header.write('00', 263)
    const checksum = header.reduce((sum, byte) => sum + byte, 0)
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148)
    blocks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

function npmFixture() {
  const requests: string[] = []
  const packages = new Map([
    ['@fixture/parent', { name: '@fixture/parent', version: '1.0.0', main: 'index.js', dependencies: { '@fixture/child': '^1.0.0' } }],
    ['@fixture/child', { name: '@fixture/child', version: '1.0.0', main: 'index.js' }]
  ])
  const archives = new Map([...packages].map(([name, pkg]) => [name, tarball(pkg)]))
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request): Response {
      const path = new URL(request.url).pathname
      requests.push(path)
      if (/%2f/i.test(path)) return new Response('Encoded slashes rejected', { status: 400 })
      for (const [name, pkg] of packages) {
        const archive = archives.get(name)!
        if (path === `/repository/npm-public/${name}/-/${name.split('/')[1]}-1.0.0.tgz`) {
          return new Response(archive, { headers: { 'content-type': 'application/octet-stream' } })
        }
        if (path === `/repository/npm-public/${name}`) {
          const version = { ...pkg, dist: {
            tarball: `${server.url}repository/npm-public/${name}/-/${name.split('/')[1]}-1.0.0.tgz`,
            integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`
          } }
          return Response.json({ name, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': version } })
        }
      }
      return Response.json({ error: 'not found' }, { status: 404 })
    }
  })
  cleanup.push(() => server.stop(true))
  return { url: `${server.url}repository/npm-public/`, requests }
}

describe('xthub-cli', () => {
  test('finds guest software by keyword and coordinate on the default site', async () => {
    const fixture = await temporaryProject()
    const item = { type: 'SOFTWARE', coordinate: 'software:node', slug: 'node', displayName: 'Node.js' }
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      if (pathname !== '/api/v1/catalog/search') return new Response(null, { status: 404 })
      const matches = ['ALL', 'SOFTWARE'].includes(searchParams.get('type') ?? '') &&
        searchParams.get('q') === item.slug && !request.headers.has('Authorization')
      return Response.json({ code: 0, data: { items: matches ? [item] : [], total: matches ? 1 : 0 } })
    } })
    cleanup.push(() => site.stop(true))
    const env = { ASTRONHUB_TEST_DEFAULT_SITE: site.url.href }
    const keyword = await run(['search', 'node'], fixture, env)
    expect(keyword.stdout).toContain(item.coordinate)
    const typed = await run(['search', 'node', '--type', 'software'], fixture, env)
    expect(typed.stdout).toContain(item.coordinate)
    const coordinate = await run(['search', item.coordinate, '--json'], fixture, env)
    expect(coordinate.code).toBe(0)
    expect(JSON.parse(coordinate.stdout).items).toEqual([item])
  }, 15_000)

  test('explains software visibility on empty searches without changing JSON results', async () => {
    const fixture = await temporaryProject()
    const page = { items: [], total: 0, page: 0, size: 20 }
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch() {
      return Response.json({ code: 0, data: page })
    } })
    cleanup.push(() => site.stop(true))
    const env = { ASTRONHUB_TEST_DEFAULT_SITE: site.url.href }
    const guest = await run(['search', 'node'], fixture, env)
    expect(guest.stdout).toContain('xthub login')
    const scoped = await run(['search', '--type', 'software'], fixture, { ...env, ASTRONHUB_TOKEN: 'sk_fixture' })
    expect(scoped.stdout).toContain('software:read')
    const json = await run(['search', 'node', '--json'], fixture, env)
    expect(JSON.parse(json.stdout)).toEqual({ ok: true, ...page })
    expect(json.stderr).toBe('')
  }, 15_000)

  test('uses the default site to check the CLI and discover dependency sources on a fresh installation', async () => {
    const fixture = await temporaryProject()
    const requests: string[] = []
    const npmRegistry = 'https://npm.example.test/private/'
    const mavenRepository = 'https://maven.example.test/public/'
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      const path = new URL(request.url).pathname
      requests.push(path)
      if (path === '/registry/cli/xthub-cli/latest.json') return Response.json({ version: '10.2.3' })
      return Response.json({ code: 0, data: { npmRegistry, mavenRepository } })
    } })
    cleanup.push(() => site.stop(true))
    const env = { ASTRONHUB_TEST_DEFAULT_SITE: site.url.href }

    const shown = await run(['config', 'show', '--json'], fixture, env)
    expect(shown.code).toBe(0)
    expect(JSON.parse(shown.stdout)).toMatchObject({
      defaultSkillRegistry: 'http://xthub.xt.com/', skillRegistry: 'http://xthub.xt.com/', config: {}
    })
    expect(shown.stderr).toContain('http://xthub.xt.com/registry/cli/xthub-cli-10.2.3.tgz')
    const fetched = await run(['config', 'fetch', '--json'], fixture, env)
    expect(fetched.code).toBe(0)
    expect(JSON.parse(fetched.stdout)).toMatchObject({ skillRegistry: 'http://xthub.xt.com/', npmRegistry, mavenRepository })
    const install = await run(['install', 'axios', '--dry-run', '--json'], fixture, env)
    expect(install.code).toBe(0)
    expect(JSON.parse(install.stdout).registry).toBe(npmRegistry)
    expect(requests.filter(path => path === '/registry/cli/xthub-cli/latest.json')).toHaveLength(3)
    expect(requests.filter(path => path === '/api/v1/cli/dependency-sources')).toHaveLength(2)
  }, 15_000)

  test('updates individual settings without losing other writes and shows the active site', async () => {
    const fixture = await temporaryProject()
    const site = 'http://127.0.0.1:1/hub/'
    const npmRegistry = 'http://127.0.0.1:1/npm/'
    const updates = await Promise.all([
      run(['config', 'set', 'skillRegistry', site, '--json'], fixture),
      run(['config', 'set', 'npmRegistry', npmRegistry, '--json'], fixture),
      run(['config', 'set', 'packageManager', 'pnpm', '--json'], fixture)
    ])
    expect(updates.map(update => update.code)).toEqual([0, 0, 0])
    const shown = await run(['config', '--json'], fixture)
    expect(JSON.parse(shown.stdout)).toMatchObject({
      defaultSkillRegistry: 'http://xthub.xt.com/',
      skillRegistry: site,
      config: { skillRegistry: site, npmRegistry, packageManager: 'pnpm' }
    })
    const override = 'http://127.0.0.1:1/override/'
    const overridden = await run(['config', 'show', '--json'], fixture, { ASTRONHUB_SKILL_REGISTRY: override })
    expect(JSON.parse(overridden.stdout)).toMatchObject({ skillRegistry: override, config: { skillRegistry: site } })
  }, 15_000)

  test('checks the site on every run and reports newer CLI versions on stderr', async () => {
    const fixture = await temporaryProject()
    let latest = '0.0.0'
    const requests: Array<{ path: string; authorization: string | null }> = []
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      requests.push({ path: new URL(request.url).pathname, authorization: request.headers.get('authorization') })
      return Response.json({ version: latest })
    } })
    cleanup.push(() => site.stop(true))
    const base = new URL('intranet/', site.url).href
    const saved = await run(['config', 'set', 'skillRegistry', base], fixture)
    expect(saved.code).toBe(0)
    expect(saved.stderr).toBe('')

    const installed = await run(['--version'], fixture)
    const current = installed.stdout.trim()
    expect(current).toMatch(/^\d+\.\d+\.\d+/)
    expect(installed.stderr).toBe('')
    latest = current
    expect((await run(['config'], fixture)).stderr).toBe('')

    latest = '10.2.3'
    const version = await run(['--version'], fixture)
    expect(version.stdout).toBe(installed.stdout)
    expect(version.stderr).toContain(`${current} → ${latest}`)
    expect(version.stderr).toContain(`${base}registry/cli/xthub-cli-${latest}.tgz`)
    const help = await run(['--help'], fixture)
    expect(help.code).toBe(0)
    expect(help.stdout).toContain('$ xthub')
    expect(help.stderr).toContain('xthub-cli update available')
    const success = await run(['config', '--json'], fixture, {
      ASTRONHUB_TOKEN: 'test-token', ASTRONHUB_NPM_TOKEN: 'npm-token', ASTRONHUB_CLI_NPM_TOKEN: 'cli-token'
    })
    expect(JSON.parse(success.stdout).ok).toBe(true)
    expect(success.stderr).toContain('xthub-cli update available')
    const failure = await run(['unknown', '--json'], fixture)
    expect(failure.code).toBe(5)
    expect(JSON.parse(failure.stderr).ok).toBe(false)
    expect(requests).toEqual(Array.from({ length: 7 }, () => ({
      path: '/intranet/registry/cli/xthub-cli/latest.json', authorization: null
    })))
  }, 15_000)

  test('checks the configured npm publication source independently of business dependencies', async () => {
    const fixture = await temporaryProject()
    const requests: Array<{ path: string; authorization: string | null }> = []
    const registry = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      const path = new URL(request.url).pathname
      const authorization = request.headers.get('authorization')
      requests.push({ path, authorization })
      if (path.startsWith('/private/') && authorization !== 'Bearer cli-token') return new Response(null, { status: 401 })
      return path.endsWith('/xthub-cli/latest') ? Response.json({ version: '10.2.3' }) : new Response(null, { status: 404 })
    } })
    cleanup.push(() => registry.stop(true))
    const releases = new URL('releases/', registry.url).href
    const dependencies = new URL('dependencies/', registry.url).href
    const viaLauncher = await run(['--version'], fixture, { npm_config_registry: releases, ASTRONHUB_CLI_NPM_TOKEN: 'cli-token' })
    expect(viaLauncher.stderr).toContain(`Install xthub-cli@10.2.3 from ${releases}`)
    const saved = await run(['config', 'set', 'cliNpmRegistry', releases], fixture)
    expect(saved.code).toBe(0)
    expect(saved.stderr).toContain(`Install xthub-cli@10.2.3 from ${releases}`)
    const result = await run(['install', 'axios', '--registry', dependencies, '--dry-run', '--json'], fixture, {
      ASTRONHUB_SKILL_REGISTRY: new URL('site/', registry.url).href
    })
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout).registry).toBe(dependencies)
    expect(result.stderr).toContain(`Install xthub-cli@10.2.3 from ${releases}`)
    const privateReleases = new URL('private/', registry.url).href
    const viaEnvironment = await run(['--version'], fixture, {
      ASTRONHUB_CLI_NPM_REGISTRY: privateReleases, ASTRONHUB_CLI_NPM_TOKEN: 'cli-token'
    })
    expect(viaEnvironment.stderr).toContain(`Install xthub-cli@10.2.3 from ${privateReleases}`)
    expect(requests).toEqual([
      ...Array.from({ length: 3 }, () => ({ path: '/releases/xthub-cli/latest', authorization: null })),
      { path: '/private/xthub-cli/latest', authorization: 'Bearer cli-token' }
    ])
  }, 15_000)

  test('unavailable or invalid version metadata does not fail the command', async () => {
    const fixture = await temporaryProject()
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      const path = new URL(request.url).pathname
      if (path.startsWith('/slow/')) return new Response(new ReadableStream())
      if (path.startsWith('/invalid/')) return Response.json({ version: 'newest' })
      return new Response(null, { status: 404 })
    } })
    cleanup.push(() => site.stop(true))
    for (const path of ['old/', 'invalid/', 'slow/']) {
      const result = await run(['--version'], fixture, { ASTRONHUB_SKILL_REGISTRY: new URL(path, site.url).href })
      expect(result.code).toBe(0)
      expect(result.stdout).toMatch(/^\d+\.\d+\.\d+/)
      expect(result.stderr).toBe('')
    }
  }, 15_000)

  test('config is isolated; dry-run selects pnpm without contacting the registry', async () => {
    const fixture = await temporaryProject()
    expect((await run(['config', 'set', 'npmRegistry', 'http://127.0.0.1:1/private/'], fixture)).code).toBe(0)
    await writeFile(join(fixture.cwd, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    const result = await run(['install', '@types/node@26.6.5', '-D', '--dry-run', '--json'], fixture)
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({ pm: 'pnpm', registry: 'http://127.0.0.1:1/private/', dryRun: true })
    expect(await readFile(join(fixture.cwd, 'package.json'), 'utf8')).not.toContain('@types/node')
    const alias = await run(['node', 'add', 'axios', '--dry-run', '--json'], fixture)
    expect(alias.code).toBe(0)
    expect(JSON.parse(alias.stdout)).toMatchObject({ pm: 'pnpm', packages: ['axios'] })
    expect(await run(['config', 'show', '--quiet'], fixture)).toEqual({ code: 0, stdout: '', stderr: '' })
    expect(JSON.parse((await run(['config', 'show', '--quiet', '--json'], fixture)).stdout)).toMatchObject({ ok: true })
    const error = await run(['update', '--quiet', '--json'], fixture)
    expect(JSON.parse(error.stderr)).toMatchObject({ ok: false, exitCode: 5 })
  })

  test('fetch saves the chosen site and installs use its current default unless overridden', async () => {
    const fixture = await temporaryProject()
    let npmRegistry = 'https://npm.example.test/private/'
    const mavenRepository = 'https://maven.example.test/repository/public/'
    let legacyResponse = false
    const requests: Array<{ path: string; authorization: string | null }> = []
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/intranet/registry/cli/xthub-cli/latest.json') return new Response(null, { status: 404 })
      requests.push({ path, authorization: request.headers.get('authorization') })
      return Response.json({ code: 0, data: legacyResponse ? { npmRegistry } : { npmRegistry, mavenRepository } })
    } })
    cleanup.push(() => site.stop(true))
    const base = new URL('intranet/', site.url).href
    const fetched = await run(['config', 'fetch', '--registry', base, '--json'], fixture, { ASTRONHUB_TOKEN: 'test-token' })
    expect(fetched.code).toBe(0)
    expect(JSON.parse(fetched.stdout)).toMatchObject({ skillRegistry: base, npmRegistry, mavenRepository })

    npmRegistry = 'https://npm2.example.test/private/'
    const install = ['install', 'axios', '--dry-run', '--json']
    const discovered = await run(install, fixture, { ASTRONHUB_NPM_TOKEN: 'test-token' })
    expect(discovered.code).toBe(0)
    expect(JSON.parse(discovered.stdout).registry).toBe(npmRegistry)
    expect(requests).toEqual(Array.from({ length: 2 }, () => ({
      path: '/intranet/api/v1/cli/dependency-sources',
      authorization: null
    })))

    npmRegistry = ''
    const missing = await run(install, fixture)
    expect(missing.code).toBe(5)
    expect(JSON.parse(missing.stderr).message).toContain('no default npm registry')
    const local = 'https://local.example.test/'
    const environment = 'https://environment.example.test/'
    const explicit = 'https://explicit.example.test/'
    expect((await run(['config', 'set', 'npmRegistry', local], fixture)).code).toBe(0)
    expect(JSON.parse((await run(install, fixture)).stdout).registry).toBe(local)
    expect(JSON.parse((await run(install, fixture, { ASTRONHUB_NPM_REGISTRY: environment })).stdout).registry).toBe(environment)
    expect(JSON.parse((await run([...install, '--registry', explicit], fixture, { ASTRONHUB_NPM_REGISTRY: environment })).stdout).registry).toBe(explicit)
    expect(requests).toHaveLength(3)

    legacyResponse = true
    const legacy = await run(['config', 'fetch', '--json'], fixture)
    expect(legacy.code).toBe(0)
    expect(JSON.parse(legacy.stdout)).toMatchObject({ mavenRepository: '' })
  }, 60_000)

  test('an old server or an invalid discovery response never becomes the saved site', async () => {
    const fixture = await temporaryProject()
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      if (new URL(request.url).pathname.startsWith('/old/')) return new Response(null, { status: 404 })
      return Response.json({ code: 0, data: { npmRegistry: 'https://user:secret@npm.example.test/' } })
    } })
    cleanup.push(() => site.stop(true))
    for (const path of ['old/', 'invalid/']) {
      const result = await run(['config', 'fetch', '--registry', new URL(path, site.url).href, '--json'], fixture)
      expect(result.code).toBe(5)
      expect(result.stderr).not.toContain('secret')
    }
    expect(JSON.parse((await run(['config', '--json'], fixture)).stdout).config).toEqual({})
  })

  test('detects workspace declaration, rejects conflicting locks, honors explicit override', async () => {
    const fixture = await temporaryProject()
    await writeFile(join(fixture.cwd, 'pnpm-lock.yaml'), '')
    await writeFile(join(fixture.cwd, 'package-lock.json'), '{}')
    await expect(detectManager(fixture.cwd)).rejects.toThrow('Conflicting lockfiles')
    expect(await detectManager(fixture.cwd, 'npm')).toBe('npm')
    await writeFile(join(fixture.cwd, 'package.json'), JSON.stringify({ packageManager: 'pnpm@10.0.0' }))
    const nested = join(fixture.cwd, 'packages/app')
    await mkdir(nested, { recursive: true })
    expect(await detectManager(nested)).toBe('pnpm')
  })

  test('missing default npm registry, unknown commands and invalid package arguments fail in JSON', async () => {
    const fixture = await temporaryProject()
    const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () =>
      Response.json({ code: 0, data: { npmRegistry: '' } })
    })
    cleanup.push(() => site.stop(true))
    for (const args of [['install', 'axios'], ['unknown'], ['install', '../outside'], ['install', 'foo@owner/repo']]) {
      const result = await run([...args, '--json'], fixture, { ASTRONHUB_TEST_DEFAULT_SITE: site.url.href })
      expect(result.code).toBe(5)
      expect(JSON.parse(result.stderr).ok).toBe(false)
    }
  })

  test('init preserves instructions, is idempotent and refuses to overwrite a different skill', async () => {
    const fixture = await temporaryProject()
    await writeFile(join(fixture.cwd, 'AGENTS.md'), '# Existing instructions\n')
    expect((await run(['init', '-a', 'codex', '--json'], fixture)).code).toBe(0)
    expect((await run(['init', '-a', 'codex', '--json'], fixture)).code).toBe(0)
    const instructions = await readFile(join(fixture.cwd, 'AGENTS.md'), 'utf8')
    expect(instructions.startsWith('# Existing instructions')).toBe(true)
    expect(instructions.match(/<!-- xthub-cli -->/g)?.length).toBe(1)
    await writeFile(join(fixture.cwd, '.agents/skills/xthub/SKILL.md'), 'custom skill')
    const conflict = await run(['init', '-a', 'codex', '--json'], fixture)
    expect(conflict.code).toBe(4)
    expect(await readFile(join(fixture.cwd, '.agents/skills/xthub/SKILL.md'), 'utf8')).toBe('custom skill')
  })

  test('init migrates the old managed pointer and preserves user content', async () => {
    const fixture = await temporaryProject()
    const instructions = join(fixture.cwd, 'AGENTS.md')
    const before = '# Existing notes\r\n\r\n'
    const after = '\r\n# Additional notes\r\n'
    const legacy = [
      '<!-- astronhub-cli -->', '## AstronHub', '',
      'When installing project dependencies or finding, installing, removing or updating Agent Skills,',
      'read `.agents/skills/astronhub/SKILL.md` and use AstronHub CLI.',
      '<!-- /astronhub-cli -->', ''
    ].join('\r\n')
    const edited = before + legacy.replace('use AstronHub CLI', 'use the team wrapper') + after
    await writeFile(instructions, edited)
    expect((await run(['init', '--json'], fixture)).code).toBe(4)
    expect(await readFile(instructions, 'utf8')).toBe(edited)

    const oldSkill = join(fixture.cwd, '.agents/skills/astronhub')
    await mkdir(oldSkill, { recursive: true })
    await writeFile(join(oldSkill, 'SKILL.md'), 'existing skill')
    await writeFile(instructions, before + legacy + after)
    expect((await run(['init', '--json'], fixture)).code).toBe(0)
    const migrated = await readFile(instructions, 'utf8')
    expect(migrated.startsWith(`${before}<!-- xthub-cli -->\r\n`)).toBe(true)
    expect(migrated).toContain('`.agents/skills/xthub/SKILL.md`')
    expect(migrated.endsWith(after)).toBe(true)
    expect(migrated).not.toContain('<!-- astronhub-cli -->')
    expect(await readFile(join(oldSkill, 'SKILL.md'), 'utf8')).toBe('existing skill')
    expect((await run(['init', '--json'], fixture)).code).toBe(0)
    expect(await readFile(instructions, 'utf8')).toBe(migrated)
  })

  test('gateway forwards tokens only upstream and translates scoped paths', async () => {
    const received: Array<{ path: string; token: string | null }> = []
    const upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
      received.push({ path: new URL(request.url).pathname, token: request.headers.get('authorization') })
      return Response.json({ name: '@scope/pkg' })
    } })
    cleanup.push(() => upstream.stop(true))
    const proxy = await startRegistryProxy(`${upstream.url}private/`, 'private-test-token')
    cleanup.push(() => proxy.close())
    expect((await fetch(`${proxy.url}@scope%2fpkg`)).status).toBe(200)
    expect(received).toEqual([{ path: '/private/@scope/pkg', token: 'Bearer private-test-token' }])
    expect((await fetch(proxy.url, { method: 'POST' })).status).toBe(405)
  })

  for (const pm of ['npm', 'pnpm']) {
    test(`${pm} installs scoped direct and indirect dependencies and writes stable lock URLs`, async () => {
      const fixture = await temporaryProject()
      const registry = npmFixture()
      const site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () =>
        Response.json({ code: 0, data: { npmRegistry: registry.url } })
      })
      cleanup.push(() => site.stop(true))
      const env = {
        npm_config_cache: join(fixture.root, 'npm-cache'),
        npm_config_update_notifier: 'false',
        ASTRONHUB_SKILL_REGISTRY: site.url.href
      }
      if (pm === 'pnpm') await writeFile(join(fixture.cwd, 'pnpm-workspace.yaml'), `storeDir: ${JSON.stringify(join(fixture.root, 'pnpm-store'))}\n`)
      const result = await run(['install', '@fixture/parent@1.0.0', '-D', '--pm', pm, '--ignore-scripts', '--non-interactive', '--json'], fixture, env)
      if (result.code !== 0) console.error(result.stderr)
      expect(result.code).toBe(0)
      expect(JSON.parse(result.stdout).pm).toBe(pm)
      const pkg = JSON.parse(await readFile(join(fixture.cwd, 'package.json'), 'utf8'))
      expect(pkg.devDependencies['@fixture/parent']).toBeDefined()
      expect(registry.requests).toContain('/repository/npm-public/@fixture/parent')
      expect(registry.requests).toContain('/repository/npm-public/@fixture/child')
      expect(registry.requests.some(path => /%2f/i.test(path))).toBe(false)
      const lock = await readFile(join(fixture.cwd, pm === 'npm' ? 'package-lock.json' : 'pnpm-lock.yaml'), 'utf8')
      const ports = [...lock.matchAll(/127\.0\.0\.1:(\d+)/g)].map(match => match[1])
      expect(ports.every(port => port === new URL(registry.url).port)).toBe(true)
      expect(await readFile(join(fixture.cwd, 'node_modules/@fixture/parent/index.js'), 'utf8')).toContain('42')
      // A second install must work from the saved manifest/lockfile through a fresh gateway.
      const reinstall = await run(['install', '--pm', pm, '--ignore-scripts', '--non-interactive', '--json'], fixture, env)
      if (reinstall.code !== 0) console.error(reinstall.stderr)
      expect(reinstall.code).toBe(0)
    }, 120_000)
  }

  test('portable archives extract tar.gz and reject traversal, duplicates and device paths', async () => {
    const { cwd } = await temporaryProject()
    const file = join(cwd, 'package')
    await writeFile(file, tarball({ name: 'test' }))
    await unpackSoftware(file, join(cwd, 'app'), 'TAR_GZ')
    expect(await readFile(join(cwd, 'app/package/index.js'), 'utf8')).toContain('42')
    for (const [index, name] of ['../escape', 'Demo', 'aux.txt', 'path:stream'].entries()) {
      await writeFile(file, zipSync({ demo: strToU8('a'), [name]: strToU8('b') }))
      await expect(unpackSoftware(file, join(cwd, String(index)), 'ZIP')).rejects.toThrow()
    }
  })

  test('catalog preserves the site prefix and software stays scoped, verified and reversible', async () => {
    const fixture = await temporaryProject()
    let version = '1.0.0'
    let format = 'ZIP'
    let damaged = false
    let downloads = 0
    let declared = false
    const server = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (req.headers.get('Authorization') !== 'Bearer sk_fixture') return new Response('', { status: 403 })
        const ok = (data: unknown) => Response.json({ code: 0, data })
        // A TAR.XZ containing one executable named tool with contents "abc".
        const bytes = format === 'TAR_XZ' ? Buffer.from('/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj4Cf/AFpdADob7NgA3P0Uib6CCRarmLJPkP+6wWR7nD2EOyp+74roX3JI4SdD3Lt/RfhRjpHJEhacI11IOdfCGxgDJQD/JgNT857ZmugLq1Hch5AFe9fYf8+f1qovPfHmAAAAAF9ki0f/TkQwAAF2gFAAAAAxhcVkscRn+wIAAAAABFla', 'base64')
          : format === 'EXE' ? strToU8('portable fixture')
            : format === 'ZIP' ? zipSync({ 'tool/info.txt': strToU8(version) }, { mtime: new Date('2020-01-01') }) : tarball({ version })
        const pkg = {
          id: version.startsWith('1') ? 1 : 2, format, status: 'PUBLISHED', targetArch: 'NOARCH',
          ...(declared ? { installer: 'portable' } : {}),
          targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX',
          byteSize: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex')
        }
        switch (url.pathname) {
          case '/hub/api/v1/catalog/search':
            if (url.searchParams.get('type') !== 'SOFTWARE' || url.searchParams.get('q') !== '内部 工具') break
            return ok({ items: [{ type: 'SOFTWARE', coordinate: 'software:tool', version }], total: 1 })
          case '/hub/api/v1/software/apps/tool':
            return ok({ slug: 'tool', status: 'PUBLISHED', releases: [
              { displayVersion: '9.0.0', packages: [{ ...pkg, status: 'TAKEN_DOWN' }] },
              { displayVersion: version, packages: [{ ...pkg, id: 3, targetArch: 'UNKNOWN' }, pkg] }
            ] })
          case `/hub/api/v1/software/packages/${pkg.id}/download-sessions`:
            if (req.method !== 'POST') break
            downloads++
            return ok({ sessionId: 'session', downloadUrl: 'https://unused.invalid' })
          case '/hub/api/v1/software/downloads/session':
            return new Response(damaged ? new Uint8Array(bytes.length) : new Uint8Array(bytes))
        }
        return new Response('', { status: 404 })
      }
    })
    cleanup.push(() => server.stop(true))
    const env = { ASTRONHUB_SKILL_REGISTRY: `${server.url}hub`, ASTRONHUB_TOKEN: 'sk_fixture' }
    const execute = (...args: string[]) => run([...args, '--json'], fixture, env)
    const success = async (...args: string[]) => {
      const result = await execute(...args)
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout)
    }
    const ref = 'software:tool'
    expect((await success('search', '内部', '工具', '--type', 'software')).items[0].coordinate).toBe(ref)
    expect((await success('info', ref + '@1.0.0')).detail.releases).toHaveLength(1)
    expect((await execute('install', 'software:../bad')).code).toBe(5)
    expect((await success('install', ref, '--dry-run')).packageId).toBe(1)
    expect((await execute('install', ref, '--interactive')).code).toBe(5)
    for (const flag of ['--yes', '--download-only', '--non-interactive']) {
      expect((await execute('install', ref, '--interactive', flag)).code).toBe(5)
    }
    expect((await execute('install', 'axios', '--download-only')).code).toBe(5)
    expect((await execute('install', ref, '--download-only', '--yes')).code).toBe(5)
    expect(downloads).toBe(0)
    const { path } = await success('install', ref + '@1.0.0')
    const file = join(path, 'tool/info.txt')
    expect(await readFile(file, 'utf8')).toBe('1.0.0')
    expect((await success('install', ref)).changed).toBe(false)
    version = '2.0.0'
    expect((await success('update', ref, '--check')).updateAvailable).toBe(true)
    expect((await success('update', '--check')).items[0].updateAvailable).toBe(true)
    expect((await execute('update')).code).toBe(5)
    expect(downloads).toBe(1)
    damaged = true
    expect((await execute('update', ref)).code).toBe(6)
    expect(await readFile(file, 'utf8')).toBe('1.0.0')
    damaged = false
    await success('update', ref)
    expect(await readFile(file, 'utf8')).toBe('2.0.0')
    await writeFile(file, 'local')
    expect((await success('list')).items[0]).toMatchObject({ coordinate: ref, status: 'modified' })
    const doctor = await execute('doctor')
    expect(doctor.code).toBe(6)
    expect(JSON.parse(doctor.stdout).issues[0].coordinate).toBe(ref)
    const batch = await execute('update', '--yes')
    expect(batch.code).toBe(1)
    expect(JSON.parse(batch.stdout).items[0]).toMatchObject({ ok: false, coordinate: ref })
    expect((await execute('uninstall', ref)).code).toBe(6)
    expect(await readFile(file, 'utf8')).toBe('local')
    await success('uninstall', ref, '--force')
    expect((await success('list')).items).toHaveLength(0)
    format = 'TAR_GZ'
    await success('install', ref)
    expect(await readFile(join(path, 'package/index.js'), 'utf8')).toContain('42')
    format = 'TAR_XZ'
    await success('install', ref)
    expect(await readFile(join(path, 'tool'), 'utf8')).toBe('abc')
    await success('uninstall', ref)
    format = 'EXE'
    const download = ['install', ref + '@2.0.0', '--download-only', '--package-id', '2', '--non-interactive']
    const target = join(fixture.cwd, 'xthub-tool-2.0.0-2.exe')
    const before = downloads
    expect(await success(...download, '--dry-run')).toMatchObject({ operation: 'download', path: target, changed: false })
    expect(await success('install', '--download-only', ref, '--dry-run')).toMatchObject({ operation: 'download', path: target })
    expect(downloads).toBe(before)
    damaged = true
    expect((await execute(...download)).code).toBe(6)
    expect(await readdir(fixture.cwd)).toEqual(['package.json'])
    damaged = false
    expect(await success(...download)).toMatchObject({ path: target, changed: true })
    expect(await readFile(target, 'utf8')).toBe('portable fixture')
    expect((await success('list')).items).toHaveLength(0)
    await writeFile(target, 'existing file')
    expect((await execute(...download)).code).toBe(4)
    expect(await readFile(target, 'utf8')).toBe('existing file')
    expect(downloads).toBe(before + 2)
    if (process.platform === 'win32') {
      format = 'MSI'
      expect((await success('install', ref, '--dry-run')).requiresConfirmation).toBe(true)
      expect((await execute('install', ref, '--non-interactive')).code).toBe(5)
      format = 'EXE'
      expect((await execute('install', ref, '--non-interactive')).code).toBe(5)
      expect((await execute('install', ref, '--installer', 'portable')).code).toBe(5)
      declared = true
      expect((await execute('install', ref, '--interactive', '--installer', 'portable')).code).toBe(5)
      await success('install', ref, '--installer', 'portable')
      expect(await readFile(join(path, 'tool.exe'), 'utf8')).toBe('portable fixture')
      await success('uninstall', ref)
    }
  }, 150_000)

  for (const host of ['codex', 'claude-code']) {
    test(`${host} MCP installs, validates, updates and removes only its own entry`, async () => {
      const fixture = await temporaryProject()
      const codex = host === 'codex'
      const home = join(fixture.home, '.codex')
      await mkdir(home)
      const config = codex ? join(home, 'config.toml') : join(fixture.cwd, '.mcp.json')
      const initial = codex ? '# keep me\r\n[mcp_servers.other]\r\ncommand = "demo"\r\n'
        : '{"mcpServers":{"other":{"command":"demo"}}}'
      await writeFile(config, initial)
      let revision = 2
      const server = Bun.serve({
        hostname: '127.0.0.1', port: 0, fetch(req) {
          if (new URL(req.url).pathname !== '/api/v1/mcp-servers/team/demo/connection-profiles') return new Response('', { status: 404 })
          return Response.json({ code: 0, data: { revision, profiles: [
            { profileKey: 'local', configurationAvailable: true, transportType: 'STDIO', commandTemplate: 'node',
              arguments: ['demo.mjs', String(revision)], variables: [
                { name: 'DEMO_TOKEN', secret: true, required: true },
                { name: 'TENANT', required: true }
              ] },
            { profileKey: 'http', configurationAvailable: true, transportType: 'STREAMABLE_HTTP',
              endpointTemplate: 'https://example.invalid/${TENANT}/mcp', variables: [{ name: 'TENANT', required: true }] }
          ] } })
        }
      })
      cleanup.push(() => server.stop(true))
      const secret = 'private-value-do-not-store'
      const env = { CODEX_HOME: home, ASTRONHUB_SKILL_REGISTRY: server.url.toString(), DEMO_TOKEN: secret }
      const ref = 'mcp:@team/demo'
      const execute = (...args: string[]) => {
        const batch = args[0] === 'list' || (args[0] === 'update' && args[1] === '--yes')
        return run([...args, ...(batch ? [] : ['-a', host]), '--non-interactive', '--json'], fixture, env)
      }
      const success = async (...args: string[]) => {
        const result = await execute(...args)
        expect(result.stderr).toBe('')
        expect(result.stdout).not.toContain(secret)
        return JSON.parse(result.stdout)
      }
      expect((await execute('install', ref, '--yes')).code).toBe(5)
      const rejected = await execute('install', ref, '--profile', 'local', '--set', 'DEMO_TOKEN=' + secret, '--yes')
      expect(rejected.code).toBe(6)
      expect(rejected.stderr).not.toContain(secret)
      const plan = await success('install', ref, '--profile', 'http', '--set', 'TENANT=space here', '--bearer-env', 'DEMO_TOKEN', '--dry-run')
      expect(plan.connection.url).toBe('https://example.invalid/space%20here/mcp')
      expect(await readFile(config, 'utf8')).toBe(initial)
      const options = ['--profile', 'local', '--set', 'TENANT=demo']
      const localPlan = await success('install', ref, ...options, '--dry-run')
      expect(localPlan.planSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(localPlan.instanceId).toBe(plan.instanceId)
      expect(localPlan.planSha256).not.toBe(plan.planSha256)
      const confirm = ['--expect-plan-sha256', localPlan.planSha256, '--yes']
      if (!codex) {
        const cwd = join(fixture.root, 'sibling')
        await mkdir(cwd)
        const sibling = join(cwd, '.mcp.json')
        await writeFile(sibling, initial)
        const foreign = await run(['install', ref, '-a', host, ...options, ...confirm, '--json'], { ...fixture, cwd }, env)
        expect(foreign.code).toBe(6)
        expect(JSON.parse(foreign.stderr).code).toBe('STALE_PLAN')
        expect(await readFile(sibling, 'utf8')).toBe(initial)
      }
      await writeFile(config, initial + ' ')
      const stale = await execute('install', ref, ...options, ...confirm)
      expect(stale.code).toBe(6)
      expect(JSON.parse(stale.stderr)).toMatchObject({ code: 'STALE_PLAN', changed: false })
      expect(await readFile(config, 'utf8')).toBe(initial + ' ')
      await writeFile(config, initial)
      const add = await success('mcp', 'add', '@team/demo', ...options, ...confirm)
      expect(add.status).toBe('configured')
      expect(add.instanceId).toBe(localPlan.instanceId)
      expect(add.revision).not.toBe(localPlan.revision)
      expect((await success('update', ref, '--check')).revision).toBe(add.revision)
      expect((await execute('install', ref, ...options, ...confirm)).code).toBe(6)
      const first = await readFile(config, 'utf8')
      expect(first).not.toContain(secret)
      expect(first).toContain('DEMO_TOKEN')
      expect(first).toContain('other')
      if (codex) expect(first.replaceAll('\r\n', '')).not.toContain('\n')
      if (codex && process.env.ASTRONHUB_TEST_HOSTS?.split(',').includes(host)) {
        const child = Bun.spawn([process.platform === 'win32' ? 'codex.cmd' : 'codex', 'mcp', 'get', 'team--demo', '--json'], {
          cwd: fixture.cwd, env: { ...process.env, ...env }, stdout: 'pipe'
        })
        expect((await new Response(child.stdout).json()).transport.env_vars).toEqual(['DEMO_TOKEN'])
        expect(await child.exited).toBe(0)
      }
      expect((await success('list')).items[0].status).toBe('configured')
      const manifest = 'version: 1\nresources:\n  - id: demo\n    ref: mcp:@team/demo\n    agent: ' +
        host + '\n    profile: local\n    set: [TENANT=demo]\n'
      await writeFile(join(fixture.cwd, 'astronhub.yaml'), manifest)
      const setup = await run(['setup', '--yes', '--json'], fixture, env)
      expect(setup.code).toBe(0)
      expect(JSON.parse(setup.stdout).applied).toEqual([])
      expect(await readFile(join(fixture.cwd, 'astronhub.lock'), 'utf8')).not.toContain(secret)
      await writeFile(config, initial)
      expect((await success('list')).items[0].status).toBe('missing')
      const recovery = await success('repair', ref, '--dry-run')
      expect(recovery.changed).toBe(false)
      expect(await readFile(config, 'utf8')).toBe(initial)
      expect((await success('repair', ref, '--yes', '--expect-plan-sha256', recovery.planSha256)).changed).toBe(true)
      revision++
      await writeFile(config, initial)
      expect((await execute('repair', ref, '--yes')).code).toBe(6)
      expect(await readFile(config, 'utf8')).toBe(initial)
      await writeFile(config, first)
      expect((await run(['sync', '--yes', '--json'], fixture, env)).code).toBe(6)
      expect((await success('update', ref, '--check')).updateAvailable).toBe(true)
      expect(await readFile(config, 'utf8')).toBe(first)
      expect((await success('update', '--yes')).items[0].version).toBe('3')
      const latest = await readFile(config, 'utf8')
      await writeFile(config, latest.replace('demo.mjs', 'edited.mjs'))
      expect((await execute('uninstall', ref, '--yes')).code).toBe(6)
      expect((await success('list')).items[0].status).toBe('modified')
      await writeFile(config, latest)
      const removal = await success('uninstall', ref, '--dry-run')
      expect(removal.fingerprint).toMatch(/^[a-f0-9]{64}$/)
      await success('mcp', 'remove', '@team/demo', '--yes', '--expect-plan-sha256', removal.planSha256)
      const final = await readFile(config, 'utf8')
      if (codex) expect(final).toBe(initial)
      else expect(JSON.parse(final)).toEqual(JSON.parse(initial))
    }, 100_000)
  }

  for (const host of ['codex', 'claude-code', 'pi']) {
    test(`${host} plugin plan and isolated host lifecycle`, async () => {
      const fixture = await temporaryProject()
      const name = 'demo'
      const ref = 'plugin:@global/demo'
      const env = {
        ASTRONHUB_SKILL_REGISTRY: '', CODEX_HOME: join(fixture.home, '.codex'),
        CLAUDE_CONFIG_DIR: join(fixture.home, '.claude'), PI_CODING_AGENT_DIR: join(fixture.home, 'pi-home'),
        HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1,localhost'
      }
      await mkdir(env.CODEX_HOME)
      await mkdir(env.CLAUDE_CONFIG_DIR)
      let version = '1.0.0'
      let corrupt = false
      let downloads = 0
      const server = Bun.serve({
        hostname: '127.0.0.1', port: 0,
        fetch(request) {
          const path = new URL(request.url).pathname
          const ok = (data: unknown) => Response.json({ code: 0, data })
          const manifest = { name, description: 'Offline plugin', version }
          const bytes = host === 'pi' ? tarball({ ...manifest, pi: { extensions: [] } }) : zipSync({
            [host === 'codex' ? '.codex-plugin/plugin.json' : '.claude-plugin/plugin.json']: strToU8(JSON.stringify(manifest)),
            'skills/test/SKILL.md': strToU8('---\nname: test\ndescription: Offline test\n---\n# Test\n')
          }, { mtime: new Date('2020-01-01') })
          const sha256 = createHash('sha256').update(bytes).digest('hex')
          const distribution = { runtimeKey: host, nativeName: name, nativeVersion: version, sha256 }
          if (path.endsWith('/versions')) return ok({ id: 5, latestReleaseId: 7, versions: [{ id: 7, version, runtimes: [host] }] })
          if (path.endsWith('/' + version)) return ok({ projectId: 5, id: 7, version, distributions: [distribution] })
          if (path.endsWith('/install')) return ok({ runtime: host, nativeName: name, version, sha256, command: 'never execute recipe text' })
          if (path.endsWith('/download')) {
            downloads++
            return new Response(corrupt ? new Uint8Array(8) : new Uint8Array(bytes))
          }
          return new Response('', { status: 404 })
        }
      })
      cleanup.push(() => server.stop(true))
      env.ASTRONHUB_SKILL_REGISTRY = server.url.toString()
      const perform = (...args: string[]) => run([...args, '--json', '--non-interactive'], fixture, env)
      const success = async (...args: string[]) => {
        const result = await perform(...args)
        expect(result.stderr).toBe('')
        expect(result.code).toBe(0)
        return JSON.parse(result.stdout)
      }
      const plan = await success('plugin', 'add', '@global/demo', '-a', host, '--dry-run')
      expect(plan.version).toBe(version)
      expect(plan.planSha256).toMatch(/^[a-f0-9]{64}$/)
      const confirm = ['--yes', '--expect-plan-sha256', plan.planSha256]
      const foreign = await perform('install', ref, '-a', host, '--registry', server.url + 'other/', ...confirm)
      expect(foreign.code).toBe(6)
      expect(JSON.parse(foreign.stderr).code).toBe('STALE_PLAN')
      version = '1.2.0'
      const stale = await perform('install', ref, '-a', host, ...confirm)
      expect(stale.code).toBe(6)
      expect(JSON.parse(stale.stderr)).toMatchObject({ code: 'STALE_PLAN', changed: false })
      version = '1.0.0'
      if (host === 'codex') {
        const config = join(env.CODEX_HOME, 'config.toml')
        await writeFile(config, '# another process edited this file')
        expect((await perform('install', ref, '-a', host, ...confirm)).code).toBe(6)
        await rm(config)
      }
      expect((await perform('install', ref, '-a', host)).code).toBe(5)
      expect(downloads).toBe(0)
      corrupt = true
      expect((await perform('install', ref, '-a', host, '--yes')).code).toBe(6)
      expect(downloads).toBe(1)
      if (!process.env.ASTRONHUB_TEST_HOSTS?.split(',').includes(host)) return
      corrupt = false
      const result = await success('install', ref, '-a', host, ...confirm)
      expect(result.status).toBe('ok')
      expect(result.instanceId).toBe(plan.instanceId)
      expect(result.revision).not.toBe(plan.revision)
      expect((await success('list')).items[0]).toMatchObject({ status: 'ok', host, version })
      await writeFile(join(fixture.cwd, 'astronhub.yaml'),
        'version: 1\nresources:\n  - id: plugin\n    ref: plugin:@global/demo\n    agent: ' + host + '\n')
      expect((await success('setup', '--yes')).applied).toEqual([])
      if (host === 'pi') {
        await writeFile(join(env.PI_CODING_AGENT_DIR, 'settings.json'), '{}')
        expect((await success('repair', ref, '-a', host, '--dry-run')).status).toBe('missing')
        expect((await success('repair', ref, '-a', host, '--yes')).status).toBe('ok')
      }
      version = '1.1.0'
      expect((await success('update', ref, '-a', host, '--check')).updateAvailable).toBe(true)
      expect((await success('plugin', 'update', '@global/demo', '-a', host, '--yes')).version).toBe(version)
      expect((await success('list')).items[0]).toMatchObject({ status: 'ok', host, version })
      expect((await success('uninstall', ref, '-a', host, '--yes')).changed).toBe(true)
      expect((await success('list')).items).toHaveLength(0)
    }, 120_000)
  }

  test('Skill add uses existing authenticated API, validates/extracts package and records inventory', async () => {
    const fixture = await temporaryProject()
    const skillText = '---\nname: demo\ndescription: A fixture\n---\n# Demo\n'
    const registry = await startFakeRegistry({ token: 'sk_fixture', skills: [{ namespace: 'global', slug: 'demo', version: '1.2.3', zipBytes: zipSync({ 'SKILL.md': strToU8(skillText) }) }] })
    cleanup.push(() => registry.stop())
    const result = await run(['skill', 'add', '@global/demo@1.2.3', '-a', 'codex', '--registry', registry.url, '--non-interactive', '--json'], fixture, { ASTRONHUB_TOKEN: 'sk_fixture' })
    if (result.code !== 0) console.error(result.stderr)
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, namespace: 'global', slug: 'demo' })
    expect(await readFile(join(fixture.cwd, '.agents/skills/demo/SKILL.md'), 'utf8')).toBe(skillText)
    expect(JSON.parse(await readFile(join(fixture.home, '.skillhub/inventory.json'), 'utf8')).items).toHaveLength(1)
    const list = await run(['skill', 'list', '--registry', registry.url, '--json'], fixture)
    expect(JSON.parse(list.stdout).items).toHaveLength(1)
    const env = { ASTRONHUB_SKILL_REGISTRY: registry.url, ASTRONHUB_TOKEN: 'sk_fixture' }
    const preview = await run(['install', 'skill:@global/demo@1.2.3', '--dry-run', '--json'], fixture, env)
    expect(JSON.parse(preview.stdout)).toMatchObject({ dryRun: true, detail: { version: '1.2.3' } })
    const install = ['install', 'skill:@global/demo@1.2.3', '--agent', 'claude-code', '--json']
    const plan = JSON.parse((await run([...install, '--dry-run'], fixture, env)).stdout)
    expect(plan.planSha256).toMatch(/^[0-9a-f]{64}$/)
    expect((await run([...install, '--expect-plan-sha256', JSON.parse(preview.stdout).planSha256], fixture, env)).code).toBe(6)
    const typed = await run([...install, '--expect-plan-sha256', plan.planSha256], fixture, env)
    expect(typed.code).toBe(0)
    expect(JSON.parse(typed.stdout)).toMatchObject({ instanceId: plan.instanceId, changed: true })
    expect(await readFile(join(fixture.cwd, '.claude/skills/demo/SKILL.md'), 'utf8')).toBe(skillText)
    const batch = await run(['update', '--check', '--json'], fixture, env)
    expect(JSON.parse(batch.stdout).items).toEqual([expect.objectContaining({ coordinate: 'skill:@global/demo', updateAvailable: false })])
    const remove = ['uninstall', 'skill:@global/demo', '--json']
    const repair = ['repair', 'skill:@global/demo', '-a', 'codex', '--json']
    await writeFile(join(fixture.cwd, 'astronhub.yaml'),
      'version: 1\nresources:\n  - id: skill\n    ref: skill:@global/demo\n    agent: codex\n')
    expect((await run(['setup', '--yes', '--json'], fixture, env)).code).toBe(0)
    await rm(join(fixture.cwd, '.agents/skills/demo'), { recursive: true })
    const restore = JSON.parse((await run([...repair, '--dry-run'], fixture, env)).stdout)
    expect(restore.targets).toHaveLength(1)
    expect((await run(repair, fixture, env)).code).toBe(5)
    expect((await run([...repair, '--yes', '--expect-plan-sha256', restore.planSha256], fixture, env)).code).toBe(0)
    await rm(join(fixture.cwd, '.agents/skills/demo'), { recursive: true })
    expect((await run(['repair', '--project', '--yes', '--json'], fixture, env)).code).toBe(0)
    expect(await readFile(join(fixture.cwd, '.agents/skills/demo/SKILL.md'), 'utf8')).toBe(skillText)
    const targets = await run([...remove, '--dry-run'], fixture, env)
    expect(JSON.parse(targets.stdout).targets).toHaveLength(2)
    const changed = join(fixture.cwd, '.claude/skills/demo/SKILL.md')
    await writeFile(changed, skillText + 'extra')
    expect((await run(remove, fixture, env)).code).toBe(6)
    expect(await readFile(changed, 'utf8')).toBe(skillText + 'extra')
    expect(await readFile(join(fixture.cwd, '.agents/skills/demo/SKILL.md'), 'utf8')).toBe(skillText)
    const deletion = JSON.parse((await run([...remove, '-a', 'codex', '--dry-run'], fixture, env)).stdout)
    expect((await run([...remove, '-a', 'codex', '--expect-plan-sha256', deletion.planSha256], fixture, env)).code).toBe(0)
    expect(JSON.parse((await run(['list', '--json'], fixture, env)).stdout).items).toEqual([
      expect.objectContaining({ host: 'claude-code', status: 'modified' })
    ])
  }, 120_000)
})
