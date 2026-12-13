import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()
const executable = process.platform === 'win32' ? 'fmt.exe' : 'fmt'
const software = zipSync({ 'data.txt': strToU8('offline'),
  [executable]: [strToU8('fmt'), { os: 3, attrs: 0o100755 << 16 }] })
const plugin = zipSync({ '.codex-plugin/plugin.json': strToU8(JSON.stringify({ name: 'demo', version: '1.0.0' })) })
const skill = strToU8('# Offline fixture')
const archive = zipSync({ 'SKILL.md': skill })
const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex')
const fingerprint = 'sha256:' + hash('SKILL.md:' + hash(skill) + '\n')
const manifest = [
  '# private-comment', 'version: 1', 'resources:',
  '  - id: connection', '    ref: mcp:lookup@2', '    agent: generic', '    bearerEnv: OFFLINE_BEARER', '    needs: [guide]',
  '  - id: guide', '    ref: skill:@team/guide', '    needs: [dataset]',
  '  - id: dataset', '    ref: software:data@1.0.0'
].join('\n')

async function setup() {
  const author = await temporaryProject()
  const user = await temporaryProject()
  const file = join(author.cwd, 'astronhub.yaml')
  await writeFile(file, manifest)
  const bundle = join(author.root, 'bundle')
  const source = join(author.root, 'exporter')
  const reviewer = join(user.root, 'reviewer')
  const token = 'sk_private_fixture'
  const secret = 'secret-environment-value'
  let requests = 0
  let downloads = 0
  let blocked = false
  let changed = false
  const site = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      requests++
      if (blocked || request.headers.get('Authorization') !== 'Bearer ' + token) return new Response('', { status: 403 })
      const path = new URL(request.url).pathname
      const ok = (data: unknown) => Response.json({ code: 0, data })
      if (path === '/api/cli/v1/auth/whoami') return ok({ handle: 'export-bot', email: 'private@example.org' })
      if (path === '/api/v1/software/apps/data') return ok({ slug: 'data', status: 'PUBLISHED', releases: [{
        displayVersion: '1.0.0', packages: [{ id: 7, format: 'ZIP', status: 'PUBLISHED', targetArch: 'NOARCH',
          targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX',
          byteSize: software.byteLength, sha256: changed ? 'f'.repeat(64) : hash(software) }]
      }] })
      if (path === '/api/v1/software/packages/7/download-sessions' && request.method === 'POST') {
        return ok({ sessionId: 'private-session' })
      }
      if (path === '/api/v1/software/downloads/private-session') {
        downloads++
        return new Response(new Uint8Array(software))
      }
      if (path === '/api/cli/v1/skills/team/guide/resolve') {
        return ok({ namespace: 'team', slug: 'guide', fingerprint, version: '1.2.0', versionId: 9,
          downloadUrl: 'https://example.invalid/?token=not-for-export' })
      }
      if (path === '/api/cli/v1/skills/team/guide/versions/1.2.0/download') {
        downloads++
        return new Response(new Uint8Array(archive))
      }
      if (path === '/api/v1/mcp-servers/global/lookup/connection-profiles') {
        return ok({ revision: 2, profiles: [{ profileKey: 'http', transportType: 'STREAMABLE_HTTP',
          endpointTemplate: 'https://example.invalid/lookup', configurationAvailable: true }] })
      }
      const base = '/api/v1/plugins/global/demo/versions'
      const version = '1.0.0'
      const distribution = { nativeName: 'demo', nativeVersion: version, sha256: hash(plugin), runtimeKey: 'codex' }
      if (path === base) return ok({ id: 5, latestReleaseId: 7, versions: [{ id: 7, version, runtimes: ['codex'] }] })
      if (path === base + '/' + version) return ok({ projectId: 5, id: 7, version, distributions: [distribution] })
      if (path === base + '/' + version + '/install') {
        return ok({ ...distribution, version, runtime: 'codex', command: 'not-for-export' })
      }
      if (path === base + '/' + version + '/download') return new Response(new Uint8Array(plugin))
      return new Response('', { status: 404 })
    }
  })
  cleanup.push(() => site.stop(true))
  const env = { ASTRONHUB_SKILL_REGISTRY: site.url.toString(), OFFLINE_BEARER: secret }
  const authorEnv = { ...env, OFFLINE_BEARER: '', ASTRONHUB_TOKEN: token }
  const execute = (args: string[], project = user, extra: Record<string, string> = env) =>
    run(['offline', ...args, '--json'], project, extra)
  const ok = async (args: string[], project = user, extra: Record<string, string> = env) => {
    const result = await execute(args, project, extra)
    if (result.code !== 0) console.error(result.stderr, result.stdout)
    expect(result.code).toBe(0)
    expect(result.stdout).not.toContain(secret)
    expect(result.stdout).not.toContain(token)
    return JSON.parse(result.stdout)
  }
  const generate = await ok(['keygen', source], author)
  expect((await ok(['keygen', reviewer])).keyId).not.toBe(generate.keyId)
  const trust = ['--trusted-source', join(source, 'public.pem')]
  const both = [...trust, '--trusted-reviewer', join(reviewer, 'public.pem')]
  const signing = ['--signing-key', join(source, 'private.pem')]
  const review = ['review', bundle, ...trust, '--signing-key', join(reviewer, 'private.pem')]
  const create = ['export', bundle, ...signing]
  const transfer = () => ok(create, author, authorEnv)
  return { author, user, file, ok, execute, bundle, trust, both, signing, review, create, transfer, env, authorEnv, reviewer,
    state: () => ({ requests, downloads }), offline: () => { blocked = true }, corrupt: () => { changed = true } }
}

describe('astronhub offline', () => {
  test('exports authenticated, sanitized releases and installs the reviewed DAG with no registry traffic', async () => {
    const f = await setup()
    expect((await f.execute(f.create, f.author)).code).toBe(2)
    expect((await f.ok([...f.create, '--dry-run'], f.author, f.authorEnv)).changed).toBe(false)
    expect(f.state().downloads).toBe(0)
    expect(await readdir(f.author.root)).not.toContain('bundle')
    expect(await f.transfer()).toMatchObject({ handle: 'export-bot', review: 'pending' })
    expect(f.state().downloads).toBe(2)
    expect(await readdir(f.author.cwd)).not.toContain('astronhub.lock')
    const source = await readFile(join(f.bundle, 'source.json'), 'utf8')
    for (const secret of ['private-comment', 'not-for-export', 'private-session', 'private@example.org',
      'sk_private_fixture', 'secret-environment-value', 'PRIVATE KEY']) expect(source).not.toContain(secret)
    const before = f.state()
    f.offline()
    const result = await f.ok(['inspect', f.bundle, ...f.trust])
    expect(result.items[2]).toMatchObject({ id: 'connection', dependencies: ['dataset', 'guide'] })
    expect((await f.execute(['install', f.bundle, ...f.both, '--yes'])).code).toBe(6)
    expect((await f.execute(['review', f.bundle, ...f.trust, ...f.signing, '--yes'])).code).toBe(6)
    expect((await f.execute(f.review)).code).toBe(5)
    expect((await f.execute([...f.review, '--yes', '--expected-digest', 'f'.repeat(64)])).code).toBe(6)
    expect((await f.ok([...f.review, '--dry-run'])).changed).toBe(false)
    expect(await readdir(f.bundle)).not.toContain('review.json')
    expect((await f.ok([...f.review, '--yes', '--expected-digest', result.digest])).review).toBe('approved')
    expect((await f.ok(['inspect', f.bundle, ...f.both])).review).toBe('approved')
    const install = ['install', f.bundle, ...f.both]
    expect((await f.execute([...install, '--yes', '--expected-digest', 'f'.repeat(64)])).code).toBe(6)
    expect((await f.execute([...install, '--yes'], f.user, { ...f.env, OFFLINE_BEARER: '' })).code).toBe(6)
    expect((await f.execute(install)).code).toBe(5)
    expect((await f.ok([...install, '--dry-run'])).project.required).toEqual(['dataset', 'guide', 'connection'])
    expect(await readdir(f.user.cwd)).toEqual(['package.json'])
    expect((await f.ok([...install, '--yes', '--expected-digest', result.digest])).project.applied).toEqual(['dataset', 'guide', 'connection'])
    const local = join(f.user.cwd, '.agents', 'skills', 'guide', 'SKILL.md')
    expect(await readFile(local, 'utf8')).toBe('# Offline fixture')
    expect(await readFile(join(f.user.cwd, '.mcp.json'), 'utf8')).toContain('Bearer ${OFFLINE_BEARER}')
    expect((await f.ok([...install, '--yes'])).project.changed).toBe(false)
    expect((await f.ok(['verify', f.bundle, ...f.both])).project.ready).toBe(true)
    await writeFile(local, 'edited')
    expect((await f.execute(['verify', f.bundle, ...f.both])).code).toBe(6)
    expect((await f.execute([...install, '--yes'])).code).toBe(6)
    expect(await readFile(local, 'utf8')).toBe('edited')
    expect(f.state()).toEqual(before)
  }, 90_000)

  test('rejects missing or modified assets, source impersonation, stale review, conflicting projects and managed manifests', async () => {
    const f = await setup()
    await f.transfer()
    const later = join(f.author.root, 'later')
    await f.ok(['export', later, ...f.signing], f.author, f.authorEnv)
    f.offline()
    const asset = join(f.bundle, hash(software))
    await rm(asset)
    const missing = await f.execute(['inspect', f.bundle, ...f.trust])
    expect(missing.code).toBe(6)
    expect(JSON.parse(missing.stdout).items[2]).toMatchObject({ status: 'blocked', blockedBy: ['dataset'] })
    expect((await f.execute([...f.review, '--yes'])).code).toBe(6)
    await writeFile(asset, new Uint8Array(software.length))
    expect((await f.execute([...f.review, '--yes'])).code).toBe(6)
    expect(await readdir(f.bundle)).not.toContain('review.json')
    await writeFile(asset, software)
    expect((await f.execute(['inspect', f.bundle, '--trusted-source', join(f.reviewer, 'public.pem')])).code).toBe(6)
    await f.ok([...f.review, '--yes'])
    const install = ['install', f.bundle, ...f.both, '--yes']
    const provenance = join(f.bundle, 'source.json')
    const original = await readFile(provenance, 'utf8')
    await writeFile(provenance, original.replace('export-bot', 'unknown'))
    expect((await f.execute(install)).code).toBe(6)
    await writeFile(provenance, original.replace('"handle": "export-bot"', '"handle": "fake", "handle": "export-bot"'))
    expect((await f.execute(['inspect', f.bundle, ...f.trust])).code).toBe(6)
    await writeFile(provenance, await readFile(join(later, 'source.json')))
    expect((await f.ok(['inspect', f.bundle, ...f.trust])).review).toBe('unverified')
    expect((await f.execute(install)).code).toBe(6)
    await writeFile(provenance, original)
    const approval = join(f.bundle, 'review.json')
    const record = await readFile(approval, 'utf8')
    await writeFile(approval, record.replace('"approved": true', '"approved": false'))
    expect((await f.execute(install)).code).toBe(6)
    await writeFile(approval, record)
    const file = join(f.user.cwd, 'astronhub.yaml')
    await writeFile(file, manifest.replace('lookup@2', 'other@2'))
    expect((await f.execute(install)).code).toBe(6)
    await writeFile(file, 'organization: {id: team}\n' + manifest)
    expect((await f.execute(install)).code).toBe(6)
    const rejected = await f.execute(['export', join(f.user.root, 'managed'), ...f.signing], f.user, f.authorEnv)
    expect(rejected.code).toBe(6)
    expect(await readdir(f.user.cwd)).not.toContain('astronhub.lock')
  }, 90_000)

  test('refuses to sign a changed release and publishes no partial directory', async () => {
    const f = await setup()
    f.corrupt()
    const result = await f.execute(f.create, f.author, f.authorEnv)
    expect(result.code).toBe(6)
    expect(JSON.parse(result.stdout).missing).toEqual(['dataset'])
    expect(await readdir(f.author.root)).not.toContain('bundle')
  }, 30_000)

  test('refills only missing or damaged releases under the original digest and preserves both signatures', async () => {
    const f = await setup()
    const { digest } = await f.transfer()
    await f.ok([...f.review, '--yes'])
    const refill = ['refill', f.bundle, ...f.trust, '--expected-digest', digest]
    const restore = [...refill, '--yes']
    const source = await readFile(join(f.bundle, 'source.json'), 'utf8')
    const review = await readFile(join(f.bundle, 'review.json'), 'utf8')
    const before = f.state().downloads
    await rm(join(f.bundle, hash(archive)))
    expect((await f.execute(restore)).code).toBe(2)
    expect((await f.execute(refill, f.author, f.authorEnv)).code).toBe(5)
    expect((await f.execute([...refill, '--dry-run'], f.author, f.authorEnv)).code).toBe(6)
    expect(f.state().downloads).toBe(before)
    const recovered = await f.ok(restore, f.author, f.authorEnv)
    expect(recovered.restored).toEqual(['guide'])
    expect(recovered.digest).toBe(digest)
    expect(f.state().downloads).toBe(before + 1)
    const damaged = join(f.bundle, hash(software))
    await writeFile(damaged, 'incomplete')
    expect((await f.ok(restore, f.author, f.authorEnv)).restored).toEqual(['dataset'])
    expect(f.state().downloads).toBe(before + 2)
    expect((await f.ok(['inspect', f.bundle, ...f.both])).review).toBe('approved')
    expect(await readFile(join(f.bundle, 'source.json'), 'utf8')).toBe(source)
    expect(await readFile(join(f.bundle, 'review.json'), 'utf8')).toBe(review)
    await writeFile(damaged, 'incomplete')
    f.corrupt()
    expect((await f.execute(restore, f.author, f.authorEnv)).code).toBe(6)
    expect(await readFile(damaged, 'utf8')).toBe('incomplete')
  }, 40_000)

  test('projects a pinned plugin recipe and tool sharing a software archive without invoking a host', async () => {
    const f = await setup()
    await writeFile(f.file, [
      'version: 1', 'resources:', '  - id: data', '    ref: software:data@1.0.0',
      '  - id: tool', '    ref: tool:fmt', '    from: software:data', '    range: ^1.0.0',
      '  - id: plugin', '    ref: plugin:demo', '    agent: codex', '    needs: [tool]'
    ].join('\n'))
    await f.transfer()
    expect(await readdir(f.bundle)).toHaveLength(3)
    expect(await readFile(join(f.bundle, 'source.json'), 'utf8')).not.toContain('not-for-export')
    f.offline()
    const before = f.state()
    await f.ok([...f.review, '--yes'])
    const plan = await f.ok(['install', f.bundle, ...f.both, '--dry-run'])
    expect(plan.project.required).toEqual(['data', 'tool', 'plugin'])
    expect(f.state()).toEqual(before)
    expect(await readdir(f.user.cwd)).toEqual(['package.json'])
  }, 30_000)

  test('reuses an existing lock, refuses drift and launches no network requests for offline tool installation', async () => {
    const f = await setup()
    await writeFile(f.file, 'version: 1\nresources:\n  - id: tool\n    ref: tool:fmt\n    from: software:data\n')
    expect((await run(['setup', '--yes', '--json'], f.author, f.authorEnv)).code).toBe(0)
    const lock = await readFile(join(f.author.cwd, 'astronhub.lock'), 'utf8')
    await f.transfer()
    f.corrupt()
    const stale = await f.execute(['export', join(f.author.root, 'stale'), ...f.signing], f.author, f.authorEnv)
    expect(stale.code).toBe(6)
    expect(await readdir(f.author.root)).not.toContain('stale')
    f.offline()
    const before = f.state()
    await f.ok([...f.review, '--yes'])
    expect((await f.ok(['install', f.bundle, ...f.both, '--yes'])).project.ready).toBe(true)
    expect(await readFile(join(f.user.cwd, 'astronhub.lock'), 'utf8')).toBe(lock)
    expect((await run(['tool', 'which', 'fmt', '--json'], f.user, f.env)).code).toBe(0)
    expect(f.state()).toEqual(before)
  }, 30_000)
})
