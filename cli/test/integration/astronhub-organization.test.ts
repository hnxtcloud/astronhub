import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()

describe('managed environments', () => {
  test('blocks distinct coordinates that target the same Skill directory or MCP host key before writing a lock', async () => {
    const fixture = await temporaryProject()
    const env = { ASTRONHUB_SKILL_REGISTRY: 'http://127.0.0.1:1/' }
    for (const resources of [
      [{ id: 'one', ref: 'skill:@a/demo' }, { id: 'two', ref: 'skill:@b/demo', agent: 'codex' }],
      [{ id: 'one', ref: 'mcp:@team/demo', agent: 'generic' },
        { id: 'two', ref: 'mcp:@global/team--demo', agent: 'claude-code' }]
    ]) {
      await writeFile(join(fixture.cwd, 'astronhub.yaml'), JSON.stringify({ version: 1, resources }))
      const response = await run(['setup', '--yes', '--json'], fixture, env)
      expect(response.stderr).toContain('Duplicate id or resource target')
      expect(await readdir(fixture.cwd)).not.toContain('astronhub.lock')
    }
  }, 20_000)

  test('binds pin to policy and identity, checks revocation before download and never applies a cached grant', async () => {
    const project = await temporaryProject()
    const payload = zipSync({ 'sample.txt': strToU8('portable') })
    const origin = { layer: 'ENTERPRISE', key: 'org', revision: 1 }
    const identity = { organizationId: 'org', membershipId: 'mid', userId: 'employee-id',
      organizationAuthorityVersion: 0, membershipAuthorityVersion: 1 }
    let resolutions = 0
    let authorizedUntil = 0
    let downloads = 0
    const events: string[] = []
    const registry = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        const ok = (data: unknown) => Response.json({ code: 0, data })
        if (request.headers.get('authorization') !== 'Bearer private-value') return new Response('', { status: 401 })
        if (url.pathname.endsWith('/org/environment/resolve') && url.searchParams.get('project') === 'atlas') {
          const allowed = ++resolutions <= authorizedUntil
          return ok({ identity, projects: ['atlas'], project: 'atlas', layers: [origin], deniedCoordinates: [],
            resources: [{ rule: { id: 'sdk', ref: 'software:sdk@1.2.3', mandatory: true, approvalRequired: true },
              source: 'software:sdk', origin, allowed, approvalRequired: true }] })
        }
        if (url.pathname.endsWith('/software/apps/sdk')) {
          return ok({ slug: 'sdk', status: 'PUBLISHED', releases: [{ displayVersion: '1.2.3', packages: [{
            id: 72, format: 'ZIP', status: 'PUBLISHED', targetArch: 'NOARCH',
            targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX',
            byteSize: payload.length, sha256: createHash('sha256').update(payload).digest('hex')
          }] }] })
        }
        if (url.pathname.endsWith('/download-sessions')) { downloads++; return ok({ sessionId: 'x' }) }
        if (url.pathname.endsWith('/downloads/x')) return new Response(new Uint8Array(payload))
        if (url.pathname.endsWith('/org/feedback/reports')) {
          const data = await request.json()
          events.push(data.entries[0].failure ?? 'ready')
          return ok({ reportId: data.reportId, recordedAt: new Date().toISOString(), replayed: false })
        }
        return new Response('', { status: 404 })
      }
    })
    cleanup.push(() => registry.stop(true))
    const env = { ASTRONHUB_SKILL_REGISTRY: registry.url.toString(), ASTRONHUB_TOKEN: 'private-value' }
    const invoke = (...args: string[]) => run([...args, '--json'], project, env)
    expect((await invoke('init', '--project', '--org', 'org', '--project-key', 'atlas')).code).toBe(0)
    expect((await invoke('init', '--project', '--org', 'other')).code).not.toBe(0)
    const denied = await invoke('plan')
    expect(JSON.parse(denied.stderr).details.blocked[0]).toMatchObject({ source: 'software:sdk', reason: 'approval-required' })
    expect(await readdir(project.cwd)).not.toContain('astronhub.lock')
    authorizedUntil = resolutions + 1
    const interrupted = await invoke('setup', '--yes')
    expect(JSON.parse(interrupted.stderr).details.failed).toBe('sdk')
    expect(downloads).toBe(0)
    expect(events).toEqual(['POLICY'])
    authorizedUntil = Infinity
    const result = await invoke('setup', '--yes')
    expect(result.stderr).toBe('')
    const state = JSON.parse(result.stdout)
    expect(state.ready).toBe(true)
    expect(state.policy.resources[0].origin).toEqual(origin)
    expect(events).toEqual(['POLICY', 'ready'])
    expect(downloads).toBe(1)
    const lock = await readFile(join(project.cwd, 'astronhub.lock'), 'utf8')
    expect(lock).not.toContain('private-value')
    expect(lock).not.toContain('employee-id')
    identity.membershipAuthorityVersion++
    expect((await invoke('sync', '--yes')).stderr).toContain('--refresh')
    expect((await invoke('plan', '--refresh')).code).toBe(0)
    authorizedUntil = 0
    expect((await invoke('sync', '--refresh', '--yes')).code).not.toBe(0)
    const before = resolutions
    expect((await invoke('setup', '--offline', '--yes')).stderr).toContain('online authorization')
    const inspected = JSON.parse((await invoke('doctor', '--project')).stdout)
    expect(inspected.policy.verified).toBe(false)
    expect(inspected.ready).toBe(true)
    expect(resolutions).toBe(before)
    expect(await readFile(join(project.cwd, 'astronhub.lock'), 'utf8')).toBe(lock)
  }, 60_000)

  test('validates profiles before submission and preserves opaque member and project IDs', async () => {
    const project = await temporaryProject()
    const events: string[] = []
    const server = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      async fetch(request) {
        const url = new URL(request.url)
        events.push(request.method + ' ' + url.pathname + url.search)
        return Response.json({ code: 0, data: request.method === 'GET' ? {} : await request.json() })
      }
    })
    cleanup.push(() => server.stop(true))
    const invoke = (...args: string[]) => run([...args, '--json'], project, { ASTRONHUB_SKILL_REGISTRY: String(server.url) })
    const file = join(project.cwd, 'profile.json')
    const profile = { layer: 'PERSONAL', revision: 0, resources: [{ id: 'tool', ref: 'software:tool' }] }
    const save = ['env', 'set', '--org', '0001', '--file', file]
    await writeFile(file, JSON.stringify({ ...profile, token: 'private-value' }))
    expect((await invoke(...save, '--yes')).stderr).toContain('Invalid environment profile')
    await writeFile(file, JSON.stringify(profile))
    expect((await invoke(...save)).code).not.toBe(0)
    expect(events).toHaveLength(0)
    expect((await invoke(...save, '--yes')).code).toBe(0)
    expect((await invoke('env', 'assignment', '--user', '0003', '--org', '0001')).code).toBe(0)
    expect((await invoke('env', 'profile', '--layer', 'project', '--key', '001', '--org', '0001')).code).toBe(0)
    expect(events).toEqual([
      'PUT /api/v1/cli/organizations/0001/environment/personal',
      'GET /api/v1/cli/organizations/0001/environment/assignment?userId=0003',
      'GET /api/v1/cli/organizations/0001/environment/profile?layer=PROJECT&key=001'
    ])
  }, 30_000)
})
