import { describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { astronhubHarness } from '../helpers/astronhub'
import { startFakeRegistry } from '../helpers/fake-registry'

const { cleanup, temporaryProject, run } = astronhubHarness()

describe('AstronHub declarative resources', () => {
  test('imports, submits, distributes and reviews definitions without arbitrary commands', async () => {
    const fixture = await temporaryProject()
    const base = { name: 'example', version: '1.0.0', description: 'Team reference' }
    const service = { ...base, kind: 'service', type: 'api', url: 'https://api.example.invalid/v1', owner: 'QA' }
    const agent = { ...base, kind: 'agent', instructions: 'Answer the question.', model: 'demo' }
    const workflow = { ...base, kind: 'workflow', steps: [
      { action: 'search', kb: 'kb-1' }, { action: 'respond', model: 'demo', instructions: 'Cite references.' }
    ] }
    const registry = await startFakeRegistry({
      token: 'sk_test',
      searchItems: [{ namespace: 'team', slug: 'service-example', latestVersion: '1.0.0', summary: 'Team API' },
        { namespace: 'team', slug: 'other', latestVersion: '1.0.0', summary: 'A normal skill' }],
      skills: [service, agent, workflow].map(def => ({
        namespace: 'team', version: '1.0.0', slug: def.kind + '-example',
        zipBytes: zipSync({ 'SKILL.md': strToU8('# ' + def.kind), 'astronhub.json': strToU8(JSON.stringify(def)) })
      }))
    })
    cleanup.push(() => registry.stop())
    let searches = 0
    let responses = 0
    let authorized = true
    const server = Bun.serve({
      hostname: '127.0.0.1', port: 0, async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname.startsWith('/api/')) {
          if (!authorized || request.headers.get('x-api-key') !== 'kb-key') return new Response('', { status: 403 })
          if (url.pathname.endsWith('/kb-1')) return Response.json({ data: { id: 'kb-1', name: 'Demo' } })
          if (url.pathname.endsWith('/knowledge-search')) {
            searches++
            return Response.json({ data: [{ id: 'cite', knowledge_id: 'doc', content: 'A passage' }] })
          }
        }
        if (request.headers.get('authorization') !== 'Bearer model-key') return new Response('', { status: 403 })
        if (url.pathname === '/v1/models') return Response.json({ data: [{ id: 'demo' }] })
        if (url.pathname === '/v1/responses') {
          const input = await request.json()
          if (input.model !== 'demo' || input.store || !input.input.includes('hello')) return new Response('', { status: 400 })
          responses++
          return Response.json({ status: 'completed', output: [
            { type: 'message', content: [{ type: 'output_text', text: input.input.includes('A passage') ? 'With sources' : 'Agent' }] }
          ] })
        }
        return new Response('', { status: 404 })
      }
    })
    cleanup.push(() => server.stop(true))
    const env = {
      ASTRONHUB_SKILL_REGISTRY: registry.url, ASTRONHUB_TOKEN: 'sk_test',
      ASTRONHUB_NEW_API_URL: server.url.toString(), ASTRONHUB_NEW_API_KEY: 'model-key',
      ASTRONHUB_WEKNORA_URL: server.url.toString(), ASTRONHUB_WEKNORA_KEY: 'kb-key'
    }
    const execute = (...args: string[]) => run([...args, '--json'], fixture, env)
    const success = async (...args: string[]) => {
      const result = await execute(...args)
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout)
    }
    await writeFile(join(fixture.cwd, 'demo.json'), JSON.stringify(workflow))
    const submit = ['workflow', 'publish', 'demo.json', '--namespace', 'team']
    expect((await execute(...submit)).code).toBe(5)
    expect((await success(...submit, '--dry-run')).validation.valid).toBe(true)
    expect(registry.received.publish).toBeNull()
    expect((await success(...submit, '--yes')).result.status).toBe('PENDING_REVIEW')
    expect(registry.received.publish).toMatchObject({ namespace: 'team', visibility: 'NAMESPACE_ONLY',
      rejectExistingVersion: true, archiveEntries: ['SKILL.md', 'astronhub.json'] })
    expect((await success('service', 'list')).items).toHaveLength(1)
    expect((await success('service', 'info', '@team/example')).item).toEqual(service)
    expect((await success('agent', 'add', '@team/example')).changed).toBe(true)
    expect((await success('agent', 'add', '@team/example')).changed).toBe(false)
    expect((await success('agent', 'info', '@team/example@1.0.0', '--local')).item).toEqual(agent)
    const local = ['workflow', 'run', 'local/example@1.0.0', '--local']
    expect((await success('workflow', 'import', 'demo.json')).changed).toBe(true)
    expect((await success(...local, '--dry-run')).knowledgeBases).toEqual(['kb-1'])
    expect((await execute(...local, '--input', 'hello')).code).toBe(5)
    expect(searches + responses).toBe(0)
    const invoked = await success(...local, '--input', 'hello', '--yes')
    expect(invoked.output).toBe('With sources')
    expect(invoked.sources).toEqual([{ kb: 'kb-1', id: 'cite', document: 'doc' }])
    expect((await success('agent', 'run', '@team/example@1.0.0', '--local', '--input', 'hello', '--yes')).output).toBe('Agent')
    authorized = false
    expect((await execute(...local, '--input', 'hello', '--yes')).code).toBe(2)
    expect(responses).toBe(2)
    expect(searches).toBe(1)
    await writeFile(join(fixture.cwd, 'bad.json'), JSON.stringify({ ...workflow, steps: [{ action: 'exec', command: 'noop' }] }))
    expect((await execute('workflow', 'import', 'bad.json')).code).toBe(6)
  }, 60_000)
})
