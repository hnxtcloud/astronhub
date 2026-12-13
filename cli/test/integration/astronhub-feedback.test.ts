import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()
const path = '/api/v1/cli/organizations/org-a/feedback/'

describe('AstronHub environment feedback', () => {
  test('only confirmed managed actions report a snapshot and an unavailable endpoint does not break sync', async () => {
    const fixture = await temporaryProject()
    const manifest = join(fixture.cwd, 'astronhub.yaml')
    const reports: string[] = []
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/api/v1/cli/organizations/org-a/environment/resolve') {
          return Response.json({ code: 0, data: {
            identity: { organizationId: 'org-a', membershipId: 'membership', userId: 'user',
              organizationAuthorityVersion: 0, membershipAuthorityVersion: 0 },
            projects: [], layers: [], deniedCoordinates: [], resources: []
          } })
        }
        if (url.pathname !== path + 'reports' || request.method !== 'POST') return new Response('', { status: 404 })
        const body = await request.json()
        reports.push(body.action)
        if (reports.length === 2) return new Response('secret', { status: 403 })
        return Response.json({ code: 0, data: { reportId: body.reportId, replayed: false, recordedAt: new Date().toISOString() } })
      }
    })
    cleanup.push(() => server.stop(true))
    await writeFile(manifest, JSON.stringify({ version: 1, organization: { id: 'org-a' }, resources: [] }))
    const invoke = async (...args: string[]) => {
      const result = await run([...args, '--registry', String(server.url), '--json'], fixture, { ASTRONHUB_TOKEN: 'test-token' })
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      expect(result.stdout).not.toContain('secret')
      return JSON.parse(result.stdout)
    }
    expect((await invoke('plan')).feedback).toBeUndefined()
    expect((await invoke('setup', '--dry-run')).feedback).toBeUndefined()
    expect((await invoke('setup', '--yes')).feedback.recorded).toBe(true)
    expect((await invoke('doctor', '--project')).feedback).toBeUndefined()
    expect((await invoke('sync', '--yes')).feedback.recorded).toBe(false)
    await writeFile(manifest, JSON.stringify({ version: 1, resources: [] }))
    expect((await invoke('sync', '--refresh', '--yes')).feedback).toBeUndefined()
    expect(reports).toEqual(['setup', 'sync'])
  }, 30_000)

  test('submits validated files with confirmation and queries the scoped summary and impact', async () => {
    const project = await temporaryProject()
    const events: string[] = []
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url)
        if (request.headers.get('authorization') !== 'Bearer test-token' || !url.pathname.startsWith(path)) {
          return new Response('secret', { status: 403 })
        }
        events.push(request.method + ' ' + url.pathname.slice(path.length))
        if (request.method === 'GET') return Response.json({ code: 0, data: { coordinate: url.searchParams.get('coordinate') } })
        const input = await request.json()
        if (request.method === 'PUT') return Response.json({ code: 0, data: { ...input, revision: 1 } })
        return Response.json({ code: 0, data: { reportId: input.reportId, recordedAt: new Date().toISOString(), replayed: false } })
      }
    })
    cleanup.push(() => server.stop(true))
    const invoke = (action: string, ...args: string[]) => run(
      ['feedback', action, 'org-a', '--registry', String(server.url), '--json', ...args], project, { ASTRONHUB_TOKEN: 'test-token' })
    const file = join(project.cwd, 'input.json')
    const entry = { id: 'build', coordinate: 'skill:@internal/build', needs: [], version: '2.0.0', applied: false }
    const usage = { reportId: randomUUID(), deploymentId: randomUUID(), action: 'use', entries: [entry] }
    await writeFile(file, JSON.stringify(usage))
    expect((await invoke('report', '--file', file)).code).toBe(5)
    const result = await invoke('report', '--file', file, '--yes')
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout).data.reportId).toBe(usage.reportId)
    await writeFile(file, JSON.stringify({ ...usage, entries: [{ ...entry, token: 'secret' }] }))
    const invalid = await invoke('report', '--file', file, '--yes')
    expect(invalid.code).toBe(6)
    expect(invalid.stderr).not.toContain('secret')
    await writeFile(file, JSON.stringify({ ...usage, entries: [{ ...entry, needs: ['build'] }] }))
    expect((await invoke('report', '--file', file, '--yes')).code).toBe(6)
    await writeFile(file, JSON.stringify(usage) + ' '.repeat(2 * 1024 * 1024))
    expect((await invoke('report', '--file', file, '--yes')).code).toBe(6)
    const budget = {
      coordinate: entry.coordinate, seats: 12, license: 'internal', currency: 'CNY',
      unitCostMinor: 300, costCenter: 'dev', revision: 0
    }
    await writeFile(file, JSON.stringify(budget) + ' '.repeat(4096))
    expect((await invoke('budget', '--file', file, '--yes')).code).toBe(6)
    await writeFile(file, JSON.stringify(budget))
    expect((await invoke('budget', '--file', file)).code).toBe(5)
    const updated = await invoke('budget', '--file', file, '--yes')
    expect(JSON.parse(updated.stdout).data).toEqual({ ...budget, revision: 1 })
    expect((await invoke('summary')).code).toBe(0)
    expect((await invoke('impact', '--coordinate', 'software:app@1')).code).toBe(5)
    const impact = await invoke('impact', '--coordinate', entry.coordinate)
    expect(JSON.parse(impact.stdout).data.coordinate).toBe(entry.coordinate)
    expect(events).toEqual(['POST reports', 'PUT budgets', 'GET summary', 'GET impact'])
  }, 30_000)

  test('managed feedback keeps the local deployment alias, omits settings and preserves an installer failure', async () => {
    const project = await temporaryProject()
    const messages: string[] = []
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        if (new URL(request.url).pathname !== path + 'reports') return new Response('', { status: 404 })
        const body = await request.text()
        messages.push(body)
        if (messages.length === 3) return new Response('secret', { status: 403 })
        return Response.json({ code: 0, data: { reportId: JSON.parse(body).reportId, replayed: false, recordedAt: new Date().toISOString() } })
      }
    })
    cleanup.push(() => server.stop(true))
    const modulePath = (name: string) => JSON.stringify(fileURLToPath(new URL('../../src/astronhub/' + name + '.ts', import.meta.url)))
    const script = [
      'import { reportDeployment } from ' + modulePath('feedback'),
      'import { Catalog } from ' + modulePath('catalog'),
      'const client = await Catalog.connect({registry: process.env.REGISTRY, token:"secret"})',
      'const org = {id:"org-a", project:"project-secret"}',
      'const resources = [{id:"node",ref:"runtime:node",from:"software:nodejs",needs:[]},',
      '{id:"mcp",ref:"mcp:@dev/server",needs:["node"],agent:"codex",set:["URL=secret"],bearerEnv:"secret"}]',
      'const pins = resources.map(r => ({id:r.id, coordinate:r.ref, version:"1", integrity:"secret"}))',
      'for (const failed of [undefined, {id:"mcp",reason:"INSTALL"}, {id:"node",reason:"VERIFY"}]) {',
      'console.log(JSON.stringify(await reportDeployment(client,org,"setup",resources,pins,["node"],failed)))',
      '}'
    ].join('\n')
    const child = Bun.spawn([process.execPath, '-e', script], {
      cwd: project.cwd, stdout: 'pipe', stderr: 'pipe',
      env: { ...process.env, ASTRONHUB_HOME: project.home, REGISTRY: String(server.url) }
    })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(stdout).not.toContain('secret')
    expect(stdout.trim().split('\n').map(line => JSON.parse(line).recorded)).toEqual([true, true, false])
    expect(messages.join('')).not.toContain('secret')
    expect(messages.join('')).not.toContain(project.cwd)
    const [first, second] = messages.map(body => JSON.parse(body))
    expect(second.deploymentId).toBe(first.deploymentId)
    expect(second.reportId).not.toBe(first.reportId)
    expect(second.entries[0].source).toBe('software:nodejs')
    expect(second.entries[1].failure).toBe('INSTALL')
    expect(second.entries[1].needs).toEqual(['node'])
  }, 20_000)
})
