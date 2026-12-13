import { describe, expect, test } from 'bun:test'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()

describe('AstronHub AI service connectors', () => {
  test('New API selection is endpoint scoped and profile creation never writes a token', async () => {
    const fixture = await temporaryProject()
    let allow = true
    let probes = 0
    const secret = 'test-model-secret'
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (!allow || request.headers.get('authorization') !== 'Bearer ' + secret || request.headers.get('x-api-key')) {
          return new Response(secret, { status: 403 })
        }
        if (path.endsWith('/v1/models')) return Response.json({ data: [{ id: 'team/demo', owned_by: 'fixture', token: secret }] })
        if (path === '/prefix/api/usage/token/') return Response.json({
          success: true, data: { total_available: 18, total_used: 2, total_granted: 20, unlimited_quota: false, name: secret }
        })
        if (path === '/prefix/v1/responses' && request.method === 'POST') {
          const input = await request.json()
          if (input.model !== 'team/demo' || input.store || input.max_output_tokens !== 16) return new Response('', { status: 400 })
          probes++
          return Response.json({ status: 'completed', output: [{ content: secret }] })
        }
        return new Response('', { status: 404 })
      }
    })
    cleanup.push(() => server.stop(true))
    const env = {
      ASTRONHUB_TOKEN: 'registry-token', ASTRONHUB_NEW_API_KEY: secret, ASTRONHUB_WEKNORA_KEY: 'other-key',
      CODEX_HOME: join(fixture.home, '.codex')
    }
    const exec = async (...args: string[]) => {
      const result = await run(['model', ...args, '--non-interactive', '--json'], fixture, env)
      expect(result.stdout + result.stderr).not.toContain(secret)
      return result
    }
    const success = async (...args: string[]) => {
      const result = await exec(...args)
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout)
    }
    const url = server.url + 'prefix/v1/'
    expect((await run(['config', 'set', 'newApiUrl', url], fixture)).code).toBe(0)
    expect((await run(['model', 'list', '--json'], fixture)).code).toBe(2)
    expect((await success('list')).items).toEqual([{ id: 'team/demo', owned_by: 'fixture' }])
    expect((await exec('use', 'absent')).code).toBe(6)
    expect((await success('use', 'team/demo', '--dry-run')).changed).toBe(false)
    expect((await exec('current')).code).toBe(5)
    expect((await success('use', 'team/demo')).changed).toBe(true)
    expect((await success('use', 'team/demo')).changed).toBe(false)
    expect((await success('info')).item.id).toBe('team/demo')
    expect((await success('quota')).quota.total_available).toBe(18)
    expect((await success('check')).verified).toBe('catalog')
    expect((await exec('check', '--probe')).code).toBe(5)
    expect((await success('check', '--probe', '--dry-run')).mayConsumeQuota).toBe(true)
    expect(probes).toBe(0)
    expect((await success('check', '--probe', '--yes')).verified).toBe('responses')
    expect(probes).toBe(1)
    expect((await success('configure', '-a', 'generic')).provider.env_key).toBe('ASTRONHUB_NEW_API_KEY')
    expect((await exec('configure', '-a', 'codex')).code).toBe(5)
    const plan = await success('configure', '-a', 'codex', '--dry-run')
    expect(await readdir(fixture.home)).not.toContain('.codex')
    expect((await success('configure', '-a', 'codex', '--yes')).changed).toBe(true)
    expect((await success('configure', '-a', 'codex', '--yes')).changed).toBe(false)
    const text = await readFile(plan.path, 'utf8')
    expect(text).not.toContain(secret)
    expect(text).toContain('ASTRONHUB_NEW_API_KEY')
    expect(text).toContain(url.slice(0, -1))
    if (process.env.ASTRONHUB_TEST_HOSTS?.split(',').includes('codex')) {
      const result = Bun.spawn([process.platform === 'win32' ? 'codex.cmd' : 'codex',
        '--profile', 'astronhub', 'mcp', 'list', '--json'], {
        cwd: fixture.cwd, env: { ...process.env, ...env, HOME: fixture.home, USERPROFILE: fixture.home }, stdout: 'pipe'
      })
      expect(await result.exited).toBe(0)
    }
    await writeFile(plan.path, text + '# edited\n')
    expect((await exec('configure', '-a', 'codex', '--yes')).code).toBe(6)
    expect(await readFile(plan.path, 'utf8')).toContain('# edited')
    const foreign = await run(['model', 'current', '--json'], fixture, { ...env, ASTRONHUB_NEW_API_URL: server.url + 'other/' })
    expect(foreign.code).toBe(5)
    allow = false
    expect((await exec('current')).code).toBe(2)
  }, 60_000)

  test('WeKnora checks permissions, prevents cross-library results and never follows an authenticated redirect', async () => {
    const fixture = await temporaryProject()
    const secret = 'test-knowledge-secret'
    const queries: unknown[] = []
    let denied = false
    let mismatch = false
    let redirect = false
    let redirected = false
    const server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path.endsWith('/redirected')) redirected = true
        if (request.headers.get('authorization') || request.headers.get('x-api-key') !== secret || denied) {
          return new Response(secret, { status: 403 })
        }
        if (redirect) return new Response(null, { status: 302, headers: { Location: '/redirected' } })
        const item = { id: 'kb-1', name: 'Docs', description: 'internal docs', storage_config: { secret } }
        if (path === '/hub/api/v1/knowledge-bases') return Response.json({ success: true, data: [item] })
        if (path === '/hub/api/v1/knowledge-bases/kb-1') return Response.json({ success: true, data: item })
        if (path === '/hub/api/v1/knowledge-search' && request.method === 'POST') {
          queries.push(await request.json())
          const entry = { id: 'chunk', knowledge_base_id: mismatch ? 'kb-2' : 'kb-1', content: 'excerpt', score: 0.83 }
          return Response.json({ data: [entry, entry] })
        }
        return new Response(null, { status: 404 })
      }
    })
    cleanup.push(() => server.stop(true))
    const env = { ASTRONHUB_WEKNORA_URL: server.url + 'hub', ASTRONHUB_WEKNORA_KEY: secret, ASTRONHUB_NEW_API_KEY: 'other' }
    const exec = async (...args: string[]) => {
      const result = await run(['kb', ...args, '--json'], fixture, env)
      expect(result.stdout + result.stderr).not.toContain(secret)
      return result
    }
    expect(JSON.parse((await exec('list')).stdout).items[0].id).toBe('kb-1')
    expect((await exec('info', '../escape')).code).toBe(5)
    expect((await exec('connect', 'kb-1', '--dry-run')).code).toBe(0)
    expect((await exec('search', 'test')).code).toBe(5)
    expect((await exec('connect', 'kb-1')).code).toBe(0)
    expect(JSON.parse((await exec('current')).stdout).item.name).toBe('Docs')
    expect((await exec('search', 'preview', '--dry-run')).code).toBe(0)
    expect(queries).toHaveLength(0)
    const result = await exec('search', '内部', '流程', '--limit', '1')
    expect(JSON.parse(result.stdout).items).toHaveLength(1)
    expect(queries).toEqual([{ query: '内部 流程', knowledge_base_id: 'kb-1' }])
    mismatch = true
    expect((await exec('search', 'test')).code).toBe(6)
    denied = true
    expect((await exec('search', 'test')).code).toBe(2)
    denied = false
    redirect = true
    expect((await exec('list')).code).toBe(3)
    expect(redirected).toBe(false)
  }, 40_000)
})
