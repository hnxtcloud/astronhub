import { describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { astronhubHarness } from '../helpers/astronhub'

const { temporaryProject, cleanup, run, entry, runtime } = astronhubHarness()

describe('AstronHub MCP stdio server', () => {
  test('read-only by default, applies only a fresh plan once in the same enabled session', async () => {
    const fixture = await temporaryProject()
    const file = join(fixture.cwd, 'astronhub.yaml')
    let submitted = 0
    const site = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        const base = '/api/v1/cli/organizations/org/'
        const grant = { id: 'grant1', organizationId: 'org', coordinate: 'software:editor', status: 'PENDING' }
        if (path === base + 'access/requests' && request.method === 'POST') {
          submitted++
          const body = await request.json()
          return Response.json({ code: 0, data: { ...grant, ...body } })
        }
        if (path === base + 'access/requests/grant1') return Response.json({ code: 0, data: grant })
        if (path === base + 'environment/resolve') return Response.json({ code: 0, data: {
          identity: { organizationId: 'org', userId: 'alice', membershipId: 'member',
            organizationAuthorityVersion: 0, membershipAuthorityVersion: 1 },
          projects: [], layers: [], resources: [], deniedCoordinates: []
        } })
        if (!new URL(request.url).pathname.endsWith('/catalog/search')) return new Response('', { status: 404 })
        return Response.json({ code: 0, data: { items: [
          { coordinate: 'skill:@global/abc', displayName: 'Review', targets: ['generic'] },
          { coordinate: 'plugin:@team/review', displayName: 'Review code', targets: ['codex'] }
        ] } })
      }
    })
    cleanup.push(() => site.stop(true))
    const env = { ASTRONHUB_SKILL_REGISTRY: site.url.toString(), ASTRONHUB_TOKEN: 'fixture-secret' }
    const cli = await run(['match', 'Review', 'code', '-a', 'codex', '--json'], fixture, env)
    expect(JSON.parse(cli.stdout).items[0].coordinate).toBe('plugin:@team/review')
    await writeFile(file, 'version: 1\nresources: []\n')
    async function connect(apply = false, request = false) {
      const child = spawn(runtime, [entry, 'mcp', 'serve', ...(apply ? ['--allow-apply'] : []),
        ...(request ? ['--allow-request'] : [])], {
        cwd: fixture.cwd, stdio: 'pipe', windowsHide: true,
        env: { ...process.env, HOME: fixture.home, USERPROFILE: fixture.home,
          ASTRONHUB_HOME: join(fixture.home, '.astronhub'), ...env }
      })
      cleanup.push(() => { if (child.exitCode === null) child.kill() })
      const exit = once(child, 'exit')
      let stderr = ''
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
      const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
      let id = 0
      async function rpc(method: string, params: object = {}) {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
        const line = (await reader.next()).value
        if (typeof line !== 'string') throw new Error('Server ended: ' + stderr)
        expect(line).not.toContain('fixture-secret')
        const response = JSON.parse(line)
        expect(response.id).toBe(id)
        return response
      }
      expect((await rpc('tools/list')).error.code).toBe(-32002)
      const init = await rpc('initialize', { protocolVersion: '2025-11-25',
        capabilities: {}, clientInfo: { name: 'fixture', version: '1.0' } })
      expect(init.result.serverInfo.name).toBe('astronhub')
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
      const tools = (await rpc('tools/list')).result.tools
      expect(tools.some((t: { name: string }) => t.name === 'apply_project')).toBe(apply)
      expect(tools.some((t: { name: string }) => t.name === 'request_access')).toBe(request)
      const call = (name: string, args: object = {}) => rpc('tools/call', { name, arguments: args })
      return { call, close: async () => {
        child.stdin.end()
        expect((await exit)[0]).toBe(0)
        expect(stderr).toBe('')
      } }
    }
    const viewer = await connect()
    const access = { org: 'org', coordinate: 'software:editor', reason: 'editor for project',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(), confirm: true }
    expect((await viewer.call('request_access', access)).error.code).toBe(-32602)
    expect((await viewer.call('resolve_environment', { org: 'org' })).result.structuredContent.identity.userId).toBe('alice')
    const matches = await viewer.call('match_task', { task: 'Review code', agent: 'codex' })
    expect(matches.result.structuredContent).toEqual(JSON.parse(cli.stdout))
    expect((await viewer.call('apply_project')).error.code).toBe(-32602)
    expect((await viewer.call('match_task', { task: 'test', registry: 'http://other.invalid/' })).error.code).toBe(-32602)
    const old = (await viewer.call('plan_project')).result.structuredContent.planId
    await viewer.close()
    const writer = await connect(true)
    expect((await writer.call('request_access', access)).error.code).toBe(-32602)
    const apply = (planId: string) => writer.call('apply_project', { planId, confirm: true })
    expect((await apply(old)).result.isError).toBe(true)
    const plan = (await writer.call('plan_project')).result.structuredContent
    expect(plan.ok).toBe(true)
    await writeFile(file, 'version: 1\ncliNode: ">=21"\nresources: []\n')
    expect((await apply(plan.planId)).result.isError).toBe(true)
    expect(await readdir(fixture.cwd)).not.toContain('astronhub.lock')
    const fresh = (await writer.call('plan_project')).result.structuredContent
    expect((await writer.call('apply_project', { planId: fresh.planId, confirm: false })).error.code).toBe(-32602)
    expect((await apply(fresh.planId)).result.structuredContent.ready).toBe(true)
    expect((await apply(fresh.planId)).result.isError).toBe(true)
    expect((await writer.call('verify_project')).result.structuredContent.ready).toBe(true)
    await writer.close()
    const applicant = await connect(false, true)
    expect((await applicant.call('request_access', { ...access, confirm: false })).error.code).toBe(-32602)
    expect(submitted).toBe(0)
    const submittedRequest = (await applicant.call('request_access', access)).result.structuredContent
    expect(submittedRequest.status).toBe('PENDING')
    expect(submitted).toBe(1)
    const status = await applicant.call('access_status', { org: 'org', id: submittedRequest.id })
    expect(status.result.structuredContent.coordinate).toBe(access.coordinate)
    expect((await applicant.call('approve_access', { org: 'org', id: submittedRequest.id })).error.code).toBe(-32602)
    await applicant.close()
  }, 45_000)
})
