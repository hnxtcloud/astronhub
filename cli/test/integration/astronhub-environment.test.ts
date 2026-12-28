import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()

function programSite(packages: Array<{ name: string; version: string; format: string; bytes: Uint8Array }>) {
  let downloads = 0
  let requests = 0
  let damaged = 0
  const releases = packages.map(({ name, version, format, bytes }, index) => ({
    name, displayVersion: version, packages: [{
      id: index + 1, format, status: 'PUBLISHED', targetArch: 'NOARCH',
      targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX',
      byteSize: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex')
    }]
  }))
  const site = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      requests++
      const path = new URL(request.url).pathname
      const ok = (data: unknown) => Response.json({ code: 0, data })
      const slug = path.split('/').pop()
      if (path.includes('/software/apps/')) {
        return ok({ slug, status: 'PUBLISHED', releases: releases.filter(p => p.name === slug) })
      }
      if (path.endsWith('/download-sessions') && request.method === 'POST') {
        downloads++
        return ok({ sessionId: path.split('/').at(-2) })
      }
      if (path.includes('/downloads/')) return new Response(damaged === Number(slug)
        ? new Uint8Array(1) : new Uint8Array(packages[Number(slug) - 1]!.bytes))
      return new Response('', { status: 404 })
    }
  })
  cleanup.push(() => site.stop(true))
  return { env: { ASTRONHUB_SKILL_REGISTRY: site.url.toString(), ASTRONHUB_TOKEN: 'sk_test' },
    downloads: () => downloads, requests: () => requests, corrupt: (id: number) => { damaged = id },
    changeHash: (id: number) => { releases[id - 1]!.packages[0]!.sha256 = 'a'.repeat(64) } }
}

describe('AstronHub environment', () => {
  test('project lock orders dependencies, resumes failures, detects drift and selects versions only in the project', async () => {
    const fixture = await temporaryProject()
    const exe = process.platform === 'win32' ? 'fmt.exe' : 'fmt'
    const fmt = zipSync({ [exe]: [strToU8('fmt'), { os: 3, attrs: 0o100755 << 16 }] })
    const tool = zipSync({ 'data.txt': strToU8('test') })
    const site = programSite([
      { name: 'fmt', version: '1.0.0', format: 'ZIP', bytes: fmt },
      { name: 'data', version: '2.0.0', format: 'ZIP', bytes: tool },
      { name: 'fmt', version: '2.0.0', format: 'ZIP', bytes: fmt }
    ])
    const execute = (...args: string[]) => run([...args, '--json'], fixture, site.env)
    const success = async (...args: string[]) => {
      const result = await execute(...args)
      if (result.code !== 0) console.error(result.stderr, result.stdout)
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout)
    }
    const file = join(fixture.cwd, 'astronhub.yaml')
    const lock = join(fixture.cwd, 'astronhub.lock')
    expect((await success('init', '--project')).changed).toBe(true)
    expect((await success('init', '--project')).changed).toBe(false)
    const manifest = 'version: 1\nresources:\n  - id: data\n    ref: software:data\n    needs: [formatter]\n  - id: formatter\n    ref: tool:fmt\n    range: "^1.0.0"\n'
    await writeFile(file, manifest.replace('^1.0.0', '^3.0.0'))
    expect((await execute('plan')).code).toBe(6)
    await writeFile(file, manifest.replace('needs: [formatter]', 'needs: [data]'))
    expect((await execute('plan')).code).toBe(6)
    await writeFile(file, manifest)
    const beforeOffline = site.requests()
    const offline = await execute('plan', '--offline')
    expect(offline.code).toBe(6)
    expect(JSON.parse(offline.stdout).missing).toEqual(['formatter', 'data'])
    expect(site.requests()).toBe(beforeOffline)
    expect((await success('plan')).items.map((i: { id: string }) => i.id)).toEqual(['formatter', 'data'])
    expect((await execute('setup')).code).toBe(5)
    expect((await success('setup', '--dry-run')).missing).toHaveLength(2)
    expect(await readdir(fixture.cwd)).not.toContain('astronhub.lock')
    expect(site.downloads()).toBe(0)
    site.corrupt(2)
    const failed = await execute('setup', '--yes')
    expect(failed.code).toBe(6)
    expect(JSON.parse(failed.stderr).details).toMatchObject({ applied: ['formatter'], failed: 'data' })
    expect((await execute('tool', 'which', 'fmt')).code).toBe(5)
    const pinned = await readFile(lock, 'utf8')
    expect(pinned).not.toContain('sk_test')
    expect(JSON.parse(pinned).resources[0]).toMatchObject({ coordinate: 'tool:fmt', version: '1.0.0' })
    const requests = site.requests()
    const check = await execute('doctor', '--project')
    expect(check.code).toBe(6)
    expect(JSON.parse(check.stdout).missing).toEqual(['data'])
    expect(site.requests()).toBe(requests)
    site.corrupt(0)
    expect((await success('setup', '--yes')).applied).toEqual(['data'])
    expect((await success('tool', 'which', 'fmt')).version).toBe('1.0.0')
    const elsewhere = await run(['tool', 'which', 'fmt', '--json'], { ...fixture, cwd: fixture.root }, site.env)
    expect(elsewhere.code).toBe(5)
    expect((await success('sync', '--yes')).changed).toBe(false)
    expect((await success('doctor', '--project')).ready).toBe(true)
    expect(await readFile(lock, 'utf8')).toBe(pinned)
    expect(site.downloads()).toBe(3)
    await success('uninstall', 'software:data')
    const missing = await execute('setup', '--offline', '--yes')
    expect(missing.code).toBe(6)
    expect(JSON.parse(missing.stdout).missing).toEqual(['data'])
    expect((await success('repair', '--project', '--yes')).applied).toEqual(['data'])
    expect(site.downloads()).toBe(4)
    site.changeHash(2)
    expect((await execute('sync', '--yes')).code).toBe(6)
    expect(site.downloads()).toBe(4)
    expect(await readFile(lock, 'utf8')).toBe(pinned)
    await writeFile(file, manifest.replace('^1.0.0', '^1.0.1'))
    expect((await execute('plan')).code).toBe(6)
    await writeFile(file, 'version: 1\nresources: []\n')
    expect((await success('sync', '--refresh', '--yes')).changed).toBe(true)
    expect((await execute('tool', 'which', 'fmt')).code).toBe(5)
    expect((await success('tool', 'list')).items).toHaveLength(1)
  }, 60_000)

  const managers = process.env.ASTRONHUB_TEST_MANAGERS?.split(',') ?? []
  for (const manager of ['pip', 'uv', 'maven', 'go'].filter(name => managers.includes(name))) {
    test('native source adapter for ' + manager, async () => {
      const fixture = await temporaryProject()
      const module = 'example.invalid/demo'
      const metadata = 'fixture_hello-1.0.0.dist-info/'
      const wheelFiles: Record<string, Uint8Array> = {
        'fixture_hello.py': strToU8('value = 42\n'),
        [metadata + 'METADATA']: strToU8('Metadata-Version: 2.1\nName: fixture-hello\nVersion: 1.0.0\n\n'),
        [metadata + 'WHEEL']: strToU8('Wheel-Version: 1.0\nGenerator: fixture\nRoot-Is-Purelib: true\nTag: py3-none-any\n')
      }
      wheelFiles[metadata + 'RECORD'] = strToU8(Object.entries(wheelFiles).map(([path, bytes]) =>
        path + ',sha256=' + createHash('sha256').update(bytes).digest('base64url') + ',' + bytes.length + '\n'
      ).join('') + metadata + 'RECORD,,\n')
      const wheel = zipSync(wheelFiles)
      const filename = 'fixture_hello-1.0.0-py3-none-any.whl'
      const pom = '<project><modelVersion>4.0.0</modelVersion><groupId>invalid.example</groupId><artifactId>parent</artifactId>' +
        '<version>1</version><packaging>pom</packaging></project>'
      const mod = 'module ' + module + '\n\ngo 1.20\n'
      const requests: string[] = []
      const site = Bun.serve({
        hostname: '127.0.0.1', port: 0,
        fetch(request) {
          const path = new URL(request.url).pathname
          requests.push(path)
          if (request.headers.has('authorization')) return new Response(null, { status: 403 })
          if (path === '/simple/fixture-hello/') return new Response(
            '<!doctype html><html><body><a href="/packages/' + filename + '#sha256=' +
            createHash('sha256').update(wheel).digest('hex') + '">' + filename + '</a></body></html>',
            { headers: { 'content-type': 'text/html' } })
          if (path === '/packages/' + filename) return new Response(new Uint8Array(wheel))
          if (path === '/maven/invalid/example/parent/1/parent-1.pom') return new Response(pom)
          if (path === '/maven/invalid/example/parent/1/parent-1.pom.sha1') return new Response(createHash('sha1').update(pom).digest('hex'))
          if (path === '/go/' + module + '/@v/v1.0.0.info') return Response.json({ Version: 'v1.0.0', Time: '2023-01-01T00:00:00Z' })
          if (path === '/go/' + module + '/@v/v1.0.0.mod') return new Response(mod)
          if (path === '/go/' + module + '/@v/v1.0.0.zip') return new Response(new Uint8Array(zipSync({
            [module + '@v1.0.0/go.mod']: strToU8(mod), [module + '@v1.0.0/example.go']: strToU8('package demo\n')
          })))
          return new Response(null, { status: 404 })
        }
      })
      cleanup.push(() => site.stop(true))
      const env = {
        ASTRONHUB_PYPI_INDEX: site.url + 'simple/',
        ASTRONHUB_GO_PROXY: site.url + 'go/',
        ASTRONHUB_MAVEN_REPOSITORY: site.url + 'maven/',
        GOPATH: join(fixture.home, 'go'), GONOSUMDB: 'example.invalid', GOENV: 'off',
        UV_CACHE_DIR: join(fixture.home, 'uv'), PIP_EXTRA_INDEX_URL: 'https://unused.invalid/',
        MAVEN_OPTS: '-Dmaven.repo.local="' + join(fixture.home, 'maven') + '"',
        NO_PROXY: 'localhost,127.0.0.1'
      }
      if (manager === 'go') await writeFile(join(fixture.cwd, 'go.mod'),
        'module example.invalid/app\n\ngo 1.20\n\nrequire ' + module + ' v1.0.0\n')
      else if (manager === 'maven') await writeFile(join(fixture.cwd, 'pom.xml'),
        '<project><modelVersion>4.0.0</modelVersion><parent><groupId>invalid.example</groupId><artifactId>parent</artifactId>' +
        '<version>1</version><relativePath/></parent><artifactId>example</artifactId></project>')
      else await writeFile(join(fixture.cwd, 'requirements.txt'), 'fixture-hello==1.0.0\n')
      const result = await run(['deps', manager, ...(manager === 'maven' ? ['validate'] : []), '--json'], fixture, env)
      if (result.code) console.error(result.stderr.slice(-1400))
      expect(result.code).toBe(0)
      expect(JSON.parse(result.stdout).pm).toBe(manager)
      if (manager === 'maven') expect(requests).toContain('/maven/invalid/example/parent/1/parent-1.pom')
      else if (manager === 'go') {
        expect(requests).toContain('/go/' + module + '/@v/v1.0.0.zip')
        expect(await readFile(join(fixture.cwd, 'go.sum'), 'utf8')).toContain(module)
      } else {
        expect(requests).toContain('/packages/' + filename)
        const python = join(fixture.cwd, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
        const check = Bun.spawn([python, '-c', 'import fixture_hello; assert fixture_hello.value == 42'], { cwd: fixture.cwd })
        expect(await check.exited).toBe(0)
      }
    }, 90_000)
  }

  test('source selection, probes and dependency plans use one internal endpoint without credentials', async () => {
    const fixture = await temporaryProject()
    let denied = false
    const requests: string[] = []
    const site = Bun.serve({
      hostname: '127.0.0.1', port: 0, fetch(req): Response {
        const url = new URL(req.url)
        requests.push(req.method + ' ' + url.pathname)
        expect(req.headers.has('authorization')).toBe(false)
        if (url.pathname === '/api/v1/cli/dependency-sources') {
          return Response.json({ code: 0, data: { npmRegistry: site.url + 'npm/', mavenRepository: site.url + 'mvn/',
            pypiIndex: site.url + 'simple/', goProxy: site.url + 'go/' } })
        }
        if (url.pathname === '/mvn/' && req.method === 'HEAD') return new Response(null, { status: 405 })
        return new Response(null, { status: denied ? 401 : 200 })
      }
    })
    cleanup.push(() => site.stop(true))
    const env = { ASTRONHUB_SKILL_REGISTRY: site.url.toString(), ASTRONHUB_TOKEN: 'fixture' }
    const result = async (...args: string[]) => run([...args, '--json'], fixture, env)
    const check = await result('source', 'check')
    expect(check.code).toBe(0)
    expect(JSON.parse(check.stdout).items).toHaveLength(4)
    expect(requests).toContain('GET /mvn/')
    denied = true
    const deniedCheck = await result('source', 'check', 'pip')
    expect(deniedCheck.code).toBe(6)
    expect(JSON.parse(deniedCheck.stdout).items[0].status).toBe('auth-required')
    expect((await result('source', 'set', 'pip', 'https://user:secret@host/simple/')).code).toBe(5)
    expect((await result('source', 'set', 'go', 'https://go.test/,direct')).code).toBe(5)
    expect((await result('source', 'set', 'uv', 'https://local.test/simple')).code).toBe(0)
    const local = await result('deps', 'pip', 'fixture==1.0', '--dry-run')
    expect(JSON.parse(local.stdout)).toMatchObject({ registry: 'https://local.test/simple/', createVenv: true })
    const override = await run(['source', 'list', 'pip', '--json'], fixture, { ...env, ASTRONHUB_PYPI_INDEX: 'https://override.test/' })
    expect(JSON.parse(override.stdout).items[0]).toMatchObject({ url: 'https://override.test/', source: 'environment' })
    expect((await result('source', 'clear', 'pip')).code).toBe(0)
    for (const [manager, path, item] of [['uv', 'simple', 'fixture'], ['maven', 'mvn', 'validate'], ['go', 'go', 'internal.test/app@v1.2.3'],
      ['npm', 'npm', 'fixture'], ['pnpm', 'npm', 'fixture']] as const) {
      const plan = await result('deps', manager, item, '--dry-run')
      expect(plan.code).toBe(0)
      expect(JSON.parse(plan.stdout)).toMatchObject({ pm: manager, registry: site.url + path + '/', dryRun: true })
    }
    expect((await result('deps', 'go', 'https://invalid', '--dry-run')).code).toBe(5)
    expect((await result('deps', 'maven', '../outside', '--dry-run')).code).toBe(5)
    await writeFile(join(fixture.cwd, 'requirements.txt'), '--extra-index-url https://other.invalid')
    expect((await result('deps', 'pip', '--dry-run')).code).toBe(5)
    expect((await readdir(fixture.cwd)).sort()).toEqual(['package.json', 'requirements.txt'])
  }, 30_000)

  test('pinned tools coexist, switch without downloads and protect modified installations', async () => {
    const fixture = await temporaryProject()
    const exe = process.platform === 'win32' ? 'fmt.exe' : 'fmt'
    const packages = ['1.0.0', '2.0.0'].map(version => ({
      name: 'formatter', version, format: 'ZIP',
      bytes: zipSync({ ['tools/' + exe]: [strToU8(version), { os: 3, attrs: 0o100755 << 16 }] })
    }))
    const { env, downloads } = programSite(packages)
    const execute = (...args: string[]) => run(['tool', ...args, '--json'], fixture, env)
    const success = async (...args: string[]) => {
      const result = await execute(...args)
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout)
    }
    const source = ['--from', 'software:formatter', '--bin', 'tools/' + exe]
    const preview = await success('install', 'fmt@1.0.0', ...source, '--dry-run')
    expect(preview.changed).toBe(false)
    expect(preview.planSha256).toMatch(/^[a-f0-9]{64}$/)
    const stale = await execute('install', 'fmt@2.0.0', ...source, '--expect-plan-sha256', preview.planSha256, '--yes')
    expect(stale.code).toBe(6)
    expect(JSON.parse(stale.stderr)).toMatchObject({ code: 'STALE_PLAN', changed: false })
    expect((await execute('install', 'fmt@1.0.0', '--bin', '../' + exe, '--yes')).code).toBe(6)
    expect((await execute('install', 'fmt@1.0.0', ...source)).code).toBe(5)
    expect(downloads()).toBe(0)
    for (const version of ['1.0.0', '2.0.0']) {
      const args = ['install', 'fmt@' + version, ...source, '--yes']
      const plan = await success('install', 'fmt@' + version, ...source, '--dry-run')
      const installed = await success(...args, '--expect-plan-sha256', plan.planSha256)
      expect(installed).toMatchObject({ changed: true, instanceId: plan.instanceId, path: plan.path })
      expect(installed.revision).not.toBe(plan.revision)
      expect((await success(...args)).changed).toBe(false)
      await success('use', 'fmt@' + version)
      expect((await success('which', 'fmt')).version).toBe(version)
    }
    expect((await success('list')).items).toHaveLength(2)
    expect((await execute('remove', 'fmt@2.0.0', '--yes')).code).toBe(6)
    const switchPlan = await success('use', 'fmt@1.0.0', '--dry-run')
    const previous = await success('use', 'fmt@1.0.0', '--expect-plan-sha256', switchPlan.planSha256)
    expect((await execute('use', 'fmt@1.0.0', '--expect-plan-sha256', switchPlan.planSha256)).code).toBe(6)
    expect((await success('which', 'fmt')).executable).toBe(previous.executable)
    const removal = await success('remove', 'fmt@2.0.0', '--dry-run')
    await success('remove', 'fmt@2.0.0', '--yes', '--expect-plan-sha256', removal.planSha256)
    expect(downloads()).toBe(2)
    expect((await run(['doctor', '--json'], fixture, env)).code).toBe(0)
    const foreign = { ...env, ASTRONHUB_SKILL_REGISTRY: 'https://other.invalid/' }
    expect(JSON.parse((await run(['tool', 'list', '--json'], fixture, foreign)).stdout).items).toHaveLength(0)
    await writeFile(previous.executable, 'edited')
    expect((await execute('exec', 'fmt')).code).toBe(6)
    expect((await run(['doctor', '--json'], fixture, env)).code).toBe(6)
    await success('unuse', 'fmt')
    expect((await execute('remove', 'fmt@1.0.0', '--yes')).code).toBe(6)
    expect(await readFile(previous.executable, 'utf8')).toBe('edited')
  }, 100_000)

  if (process.env.ASTRONHUB_TEST_PROGRAMS) {
    test('real runtime archives install, switch and forward arguments without a shell', async () => {
      const fixture = await temporaryProject()
      const root = process.env.ASTRONHUB_TEST_PROGRAMS!
      const names = (await readdir(root)).filter(file => file.endsWith('.tgz'))
      const packages = await Promise.all(names.map(async file => {
        const [name, version] = file.slice(0, -4).split('@')
        return { name: name!, version: version!, format: 'TAR_GZ', bytes: await readFile(join(root, file)) }
      }))
      const { env, downloads } = programSite(packages)
      const invoke = async (...args: string[]) => {
        const result = await run(['runtime', '--json', ...args], fixture, env)
        expect(result.stderr).toBe('')
        expect(result.code).toBe(0)
        return JSON.parse(result.stdout)
      }
      const nodes = packages.filter(p => p.name === 'node')
      expect(nodes.length).toBeGreaterThanOrEqual(2)
      for (const { name, version } of packages) {
        const spec = name + '@' + version
        await invoke('install', spec, '--yes')
        await invoke('use', spec)
        const info = await invoke('exec', name, '--', name === 'java' ? '-version' : '--version')
        expect(info.stdout + info.stderr).toContain(version)
      }
      const first = nodes[0]!
      await invoke('use', 'node@' + first.version)
      const result = await invoke('exec', 'node', '--', '-p', 'JSON.stringify([process.versions.node,process.argv[1],process.env.ASTRONHUB_TOKEN])', 'literal & | text')
      expect(JSON.parse(result.stdout)).toEqual([first.version, 'literal & | text', null])
      const missing = await run(['runtime', 'exec', 'node', '--json', '--', '-e', 'process.exit(23)'], fixture, env)
      expect(missing.code).toBe(23)
      expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, exitCode: 23 })
      expect(downloads()).toBe(packages.length)
      const info = await invoke('env')
      expect(info.env.JAVA_HOME).toBeDefined()
      expect(info.env.PYTHONDONTWRITEBYTECODE).toBe('1')
      for (const { name, version } of packages) {
        const spec = name + '@' + version
        const selected = (await invoke('list')).items.find((p: { active: boolean; name: string }) => p.active && p.name === name)
        if (selected?.version === version) await invoke('unuse', name)
        await invoke('remove', spec, '--yes')
      }
      expect((await invoke('list')).items).toHaveLength(0)
    }, 180_000)
  }
})
