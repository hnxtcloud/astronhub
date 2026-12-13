import { describe, expect, test } from 'bun:test'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()
const coordinate = 'skill:@team/example'
const expiresAt = '2099-01-01T00:00:00Z'

async function fixture() {
  const project = await temporaryProject()
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const service = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const base = '/api/v1/cli/organizations/org-1/access'
      if (!url.pathname.startsWith(base) || request.headers.get('authorization') !== 'Bearer fake-token') {
        return new Response('', { status: 403 })
      }
      const path = url.pathname.slice(base.length)
      const body: unknown = request.method === 'POST' ? await request.json() : undefined
      calls.push({ method: request.method, path: path + url.search, body })
      const ok = (data: unknown) => Response.json({ code: 0, data })
      const entry = { organizationId: 'org-1', id: 'req-1', coordinate, operation: 'install', status: 'PENDING' }
      if (path === '/check') return ok({ allowed: false })
      if (path === '/requests' && request.method === 'GET') return ok({ items: [entry], total: 1 })
      if (path.endsWith('/delegate')) return ok({ ...entry, id: 'deleg-1', userId: 'bob', parentId: 'req-1' })
      if (path.endsWith('/reject')) return new Response('do not expose', { status: 403 })
      if (path.endsWith('/mismatch')) return ok({ ...entry, id: 'mismatch', organizationId: 'org-2' })
      return ok(entry)
    }
  })
  cleanup.push(() => service.stop(true))
  const env = { ASTRONHUB_SKILL_REGISTRY: service.url.toString(), ASTRONHUB_TOKEN: 'fake-token' }
  const execute = (...args: string[]) => run(['access', ...args, '--org', 'org-1', '--json'], project, env)
  return { calls, execute }
}

describe('AstronHub organization access', () => {
  test('previews and validates mutations without submitting', async () => {
    const { calls, execute } = await fixture()
    const request = ['request', coordinate, '--expires-at', expiresAt, '--reason', 'build']
    const preview = await execute(...request, '--dry-run')
    expect(preview.code).toBe(0)
    expect(JSON.parse(preview.stdout)).toMatchObject({ dryRun: true, change: { coordinate, operation: 'install' } })
    const numeric = await execute('delegate', 'req-1', '--user=00012345678901234567890',
      '--reason', '001', '--expires-at', expiresAt, '--dry-run')
    expect(numeric.code).toBe(0)
    expect(JSON.parse(numeric.stdout).change).toMatchObject({ userId: '00012345678901234567890', reason: '001' })
    expect((await execute(...request)).code).toBe(5)
    expect((await execute('request', coordinate + '@1.0.0', '--reason', 'build', '--expires-at', expiresAt, '--yes')).code).toBe(5)
    expect((await execute('check', coordinate, '--operation', 'publish')).code).toBe(5)
    expect((await execute('approve', '../other', '--reason', 'ok', '--yes')).code).toBe(5)
    expect((await execute('delegate', 'req-1', '--reason', 'ok', '--expires-at', expiresAt, '--yes')).code).toBe(5)
    expect((await execute('request', coordinate, '--reason', 'ok', '--expires-at', '2001-01-01T00:00:00Z', '--yes')).code).toBe(5)
    expect(calls).toHaveLength(0)
  }, 15000)

  test('routes membership reads and preserves negative access checks', async () => {
    const { calls, execute } = await fixture()
    expect((await execute('list', '--scope', 'pending', '--page', '1', '--limit', '25')).code).toBe(0)
    const status = await execute('status', 'req-1')
    expect(JSON.parse(status.stdout)).toMatchObject({ id: 'req-1', status: 'PENDING', organizationId: 'org-1' })
    const check = await execute('check', coordinate)
    expect(JSON.parse(check.stdout)).toMatchObject({ allowed: false, coordinate, operation: 'install' })
    expect(calls.map(call => call.path)).toEqual([
      '/requests?scope=pending&page=1&size=25', '/requests/req-1',
      '/check?coordinate=skill%3A%40team%2Fexample&operation=install'
    ])
    expect((await execute('status', 'mismatch')).code).toBe(6)
  }, 10000)

  test('writes exact decision payloads and does not disclose upstream failures', async () => {
    const { calls, execute } = await fixture()
    const confirm = ['--reason', 'build', '--yes']
    expect((await execute('request', coordinate, '--expires-at', expiresAt, ...confirm)).code).toBe(0)
    expect((await execute('approve', 'req-1', ...confirm)).code).toBe(0)
    expect((await execute('delegate', 'req-1', '--user', 'bob', '--expires-at', expiresAt, ...confirm)).code).toBe(0)
    expect((await execute('revoke', 'req-1', ...confirm)).code).toBe(0)
    const denied = await execute('reject', 'req-1', ...confirm)
    expect(denied.code).toBe(2)
    expect(denied.stderr).not.toContain('do not expose')
    expect(calls).toEqual([
      { method: 'POST', path: '/requests', body: { coordinate, operation: 'install', expiresAt, reason: 'build' } },
      { method: 'POST', path: '/requests/req-1/approve', body: { reason: 'build' } },
      { method: 'POST', path: '/requests/req-1/delegate', body: { userId: 'bob', expiresAt, reason: 'build' } },
      { method: 'POST', path: '/requests/req-1/revoke', body: { reason: 'build' } },
      { method: 'POST', path: '/requests/req-1/reject', body: { reason: 'build' } }
    ])
  }, 12000)
})
