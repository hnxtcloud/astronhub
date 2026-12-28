import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, readdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { astronhubHarness } from '../helpers/astronhub'

const { run, temporaryProject, cleanup } = astronhubHarness()
const fixtureScript = new URL('../../scripts/dependency-fixture.mjs', import.meta.url).href
const { startFixture } = await import(fixtureScript) as {
  startFixture(): Promise<{ registry: string; close(): void; files: Map<string, Buffer>; requests: string[] }>
}
async function setup() {
  const project = await temporaryProject()
  const site = await startFixture()
  cleanup.push(() => site.close())
  const command = async (args: string[], extra: Record<string, string> = {}) => {
    const result = await run(['dependency', ...args, '--json', '--quiet', '--non-interactive'], project,
      { ASTRONHUB_NPM_REGISTRY: site.registry, ...extra })
    if (result.code) expect(result.stdout).toBe('')
    else expect(result.stderr).toBe('')
    const data = JSON.parse(result.code ? result.stderr : result.stdout)
    if (result.code) expect(data.exitCode).toBe(result.code)
    return data
  }
  const apply = (plan: { planId: string; digest: string }, extra?: Record<string, string>) =>
    command(['apply', '--plan-id', plan.planId, '--expect', plan.digest, '--yes'], extra)
  return { project, site, command, apply }
}

test('dependency queries use an explicit source without writing or leaking credentials', async () => {
  const { project, site, command } = await setup()
  const before = await readFile(join(project.cwd, 'package.json'))
  const env = { ASTRONHUB_NPM_REGISTRY: '', ASTRONHUB_TOKEN: 'site-only', ASTRONHUB_SKILL_REGISTRY: new URL('/', site.registry).href }
  const search = await command(['search', 'demo', '--page', '0', '--limit', '1'], env)
  expect(search).toMatchObject({ ok: true, last: false, registry: site.registry, items: [{ name: '@sample/demo', latest: '1.2.0' }] })
  expect(await command(['search', 'demo', '--page', '1', '--limit', '1'])).toMatchObject({ last: true, items: [{ name: 'demo' }] })
  expect((await command(['search', 'nothing'])).items).toEqual([])
  expect((await command(['versions', '@sample/demo'])).versions).toHaveLength(2)
  for (const [name, code] of [['expired', 'AUTH_EXPIRED'], ['forbidden', 'FORBIDDEN'], ['absent', 'NOT_FOUND']] as const) {
    expect(await command(['versions', name])).toMatchObject({ code, changed: false, files: [] })
  }
  expect((await command(['versions', 'demo', '--version', '8.0.0'])).code).toBe('NOT_FOUND')
  expect((await command(['search', 'foo', '--limit', '101'])).exitCode).toBe(5)
  expect(await command(['search', 'foo', '--limit'])).toMatchObject({ code: 'INVALID_ARGUMENT', changed: false })
  const unset = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ code: 0, data: { npmRegistry: '' } }) })
  cleanup.push(() => unset.stop(true))
  expect((await command(['search', 'demo', '--registry', unset.url.href], env)).code).toBe('SOURCE_UNSET')
  expect((await command(['search', 'demo'], { ASTRONHUB_NPM_REGISTRY: 'http://127.0.0.1:1/' })).code).toBe('OFFLINE')
  expect(await readFile(join(project.cwd, 'package.json'))).toEqual(before)
  expect(await readdir(project.cwd)).toEqual(['package.json'])
  expect(await readdir(project.home)).toEqual([])
}, 90_000)

for (const [pm, workspace] of [['npm', '.'], ['npm', 'packages/a'], ['pnpm', 'packages/a'], ['pnpm', '.']] as const) {
  test('dependency add/update with ' + pm + ' at ' + workspace, async () => {
    const { project: { cwd }, command, apply } = await setup()
    if (workspace !== '.' || pm === 'pnpm') {
      for (const name of ['a', 'b']) {
        await mkdir(join(cwd, 'packages', name), { recursive: true })
        await writeFile(join(cwd, 'packages', name, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
      }
      if (pm === 'pnpm') await writeFile(join(cwd, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n')
      else await writeFile(join(cwd, 'package.json'), JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }))
    }
    for (const [operation, version] of [['add', '1.1.0'], ['update', '1.2.0']] as const) {
      const args = ['plan', '@sample/demo', '--pm', pm, '--workspace', workspace, '--operation', operation,
        '--version', version, '--save', 'dev', '--source', 'npmRegistry']
      const manifest = join(cwd, workspace, 'package.json')
      const before = await readFile(manifest)
      const plan = await command(args)
      expect(plan).toMatchObject({ ok: true, dryRun: true, scripts: 'deny', package: { version } })
      if (operation === 'add') {
        expect(plan.files[1].before).toBeNull()
        if (pm === 'npm' && workspace === '.') expect((await command(args)).digest).toBe(plan.digest)
      }
      expect(await readFile(manifest)).toEqual(before)
      const receipt = await apply(plan)
      expect(receipt).toMatchObject({ ok: true, dryRun: false, digest: plan.digest, version })
      expect((await apply(plan)).code).toBe('STALE_PLAN')
      for (const file of plan.files) {
        expect('sha256:' + createHash('sha256').update(await readFile(join(cwd, file.path))).digest('hex')).toBe(file.after)
      }
      expect(JSON.parse(await readFile(manifest, 'utf8')).devDependencies['@sample/demo']).toBe(version)
      const installed = join(cwd, pm === 'npm' ? '.' : workspace, 'node_modules/@sample/demo')
      expect(JSON.parse(await readFile(join(installed, 'package.json'), 'utf8')).version).toBe(version)
      expect(await access(join(installed, 'script-ran')).then(() => true, () => false)).toBe(false)
      if (workspace !== '.' || pm === 'pnpm') {
        expect(await readFile(join(cwd, 'packages/b/package.json'), 'utf8')).toBe('{"name":"b","version":"1.0.0"}')
      }
    }
  }, 180_000)
}

test('dependency confirmation rejects drift, ambiguity, links, bad SRI and stale plans', async () => {
  const { project: { root, cwd, home }, command, apply, site } = await setup()
  const args = ['plan', 'demo', '--pm', 'npm', '--version', '1.2.0', '--save', 'prod', '--operation', 'add']
  for (const path of ['../outside', '*', 'not-a-member']) {
    expect((await command([...args, '--workspace', path])).code).toBe('AMBIGUOUS_WORKSPACE')
  }
  const plan = await command(args)
  expect(plan.ok).toBe(true)
  expect((await apply({ ...plan, digest: 'sha256:' + '0'.repeat(64) })).code).toBe('STALE_PLAN')
  const expiry = join(home, '.astronhub/dependency-plans', plan.planId + '.json')
  const cached = JSON.parse(await readFile(expiry, 'utf8'))
  await writeFile(expiry, JSON.stringify({ ...cached, expires: 0 }))
  expect((await apply(plan)).code).toBe('STALE_PLAN')
  const fresh = await command(args)
  const edit = '{"name":"edited","private":true}'
  await writeFile(join(cwd, 'package.json'), edit)
  expect((await apply(fresh)).code).toBe('STALE_PLAN')
  expect(await readFile(join(cwd, 'package.json'), 'utf8')).toBe(edit)
  const corrupt = await command(args)
  site.files.set('/npm/demo/-/demo-1.2.0.tgz', Buffer.from('corrupt'))
  expect((await apply(corrupt)).code).toBe('INTEGRITY_MISMATCH')
  await writeFile(join(cwd, 'pnpm-lock.yaml'), '')
  expect((await command(args)).code).toBe('LOCK_CONFLICT')
  await mkdir(join(root, 'outside'))
  await symlink(join(root, 'outside'), join(cwd, 'link'), 'junction')
  await writeFile(join(cwd, 'package.json'), '{"name":"fixture","workspaces":["link"]}')
  expect((await command([...args, '--workspace', 'link'])).code).toBe('AMBIGUOUS_WORKSPACE')
}, 120_000)

test('dependency apply rejects a changed source and a competing writer before any edits', async () => {
  const { project: { cwd }, command, apply } = await setup()
  const args = ['plan', 'demo', '--pm', 'npm', '--version', '1.2.0', '--save', 'prod', '--operation', 'add']
  const before = await readFile(join(cwd, 'package.json'))
  expect((await command(args, { ASTRONHUB_HOME: join(cwd, '.cache') })).code).toBe('UNSUPPORTED')
  const lock = join(cwd, 'package-lock.json')
  await writeFile(lock, JSON.stringify({ packages: { 'node_modules/example': { resolved: 'https://other.invalid/example.tgz' } } }))
  expect((await command(args)).code).toBe('UNSUPPORTED')
  await unlink(lock)
  const plan = await command(args)
  expect(await apply(plan, { ASTRONHUB_NPM_REGISTRY: 'http://127.0.0.1:1/' }))
    .toMatchObject({ code: 'STALE_PLAN', changed: false })
  const another = await command(args)
  await mkdir(join(cwd, '.xthub-dependency.lock'))
  expect(await apply(another)).toMatchObject({ code: 'LOCK_CONFLICT', changed: false })
  expect(await readFile(join(cwd, 'package.json'))).toEqual(before)
  expect((await readdir(cwd)).sort()).toEqual(['.xthub-dependency.lock', 'package.json'])
}, 120_000)

test('explicit scripts warning and failure report the potentially changed files', async () => {
  const { project: { cwd }, command, apply } = await setup()
  const path = join(cwd, 'package.json')
  const before = JSON.stringify({ name: 'fixture', scripts: { prepare: 'node -e "process.exit(11)"' } })
  await writeFile(path, before)
  const plan = await command(['plan', 'demo', '--pm', 'npm', '--version', '1.2.0', '--save', 'prod',
    '--operation', 'add', '--scripts', 'allow'])
  expect(plan.warning).toContain('arbitrary code')
  expect(await readFile(path, 'utf8')).toBe(before)
  expect(await apply(plan)).toMatchObject({ code: 'PARTIAL_WRITE', changed: true, retryable: false, files: plan.files })
  expect(JSON.parse(await readFile(path, 'utf8')).dependencies.demo).toBe('1.2.0')
}, 120_000)
