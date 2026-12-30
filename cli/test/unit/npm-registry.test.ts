import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { npmRegistryCommand } from '../../src/astronhub/npm-registry'

const original = new Map<string, string | undefined>()
function env(key: string, value?: string) {
  if (!original.has(key)) original.set(key, process.env[key])
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
let root: string
let user: string
const target = 'https://mirror.example.com/'
const set = (url = target) => npmRegistryCommand('registry', ['set', url], { yes: true })
const restore = () => npmRegistryCommand('registry', ['restore'], { yes: true })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xthub-npm-registry-'))
  user = join(root, 'user.npmrc')
  env('ASTRONHUB_HOME', join(root, 'config'))
  env('npm_config_userconfig', user)
  env('npm_config_registry')
  env('npm_config_cache', join(root, 'cache'))
})
afterEach(async () => {
  for (const [key, value] of original) env(key, value)
  original.clear()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

describe('npm user registry', () => {
  test('requires confirmation, previews without side effects, and removes only its own key on restore', async () => {
    await expect(npmRegistryCommand('registry', ['set', target], {})).rejects.toThrow('--yes')
    expect(await npmRegistryCommand('registry', ['set', target], { dryRun: true, yes: true }))
      .toMatchObject({ target, previous: null, wouldChange: true, changed: false })
    expect(await readdir(root)).toEqual([])
    expect(await set()).toMatchObject({ changed: true })
    expect(await set()).toMatchObject({ changed: false })
    await writeFile(user, (await readFile(user, 'utf8')) + 'strict-ssl=true')
    expect(await restore()).toMatchObject({ changed: true, target: null })
    expect(await readFile(user, 'utf8')).toBe('strict-ssl=true')
  })

  test('refuses to apply a preview after the user changes the registry or selects another target', async () => {
    const preview = await npmRegistryCommand('registry', ['set', target], { dryRun: true })
    if (!('planSha256' in preview)) throw new Error('missing plan')
    const confirm = (url: string) => npmRegistryCommand('registry', ['set', url], { yes: true, expectPlanSha256: preview.planSha256 })
    await expect(confirm('https://other.example/')).rejects.toMatchObject({ details: { code: 'STALE_PLAN' } })
    await writeFile(user, 'registry=https://manual.example/')
    await expect(confirm(target)).rejects.toMatchObject({ details: { code: 'STALE_PLAN' } })
    expect(await readFile(user, 'utf8')).toBe('registry=https://manual.example/')
  })

  test('preserves bytes, comments, auth and scoped registries across multiple changes and restores', async () => {
    const text = '\uFEFF# user\r\nregistry = "https://old.example" ; original\r\n@foo:registry=https://foo.example/\r\n//foo.example/:_authToken=private'
    await writeFile(user, text)
    await set()
    expect(await readFile(user, 'utf8')).toBe(text.replace('"https://old.example"', target))
    await set('https://second.example/')
    const backup = join(root, 'config', 'npm-registry')
    const record = await readFile(join(backup, (await readdir(backup))[0]!), 'utf8')
    expect(record).not.toContain('private')
    await restore()
    expect(await readFile(user, 'utf8')).toBe(text)
  })

  test('never overwrites manual registry changes during restore or malformed files during set', async () => {
    await set()
    const changed = 'registry=https://other.example/'
    await writeFile(user, changed)
    await expect(restore()).rejects.toThrow('manual changes')
    expect(await readFile(user, 'utf8')).toBe(changed)
    for (const raw of [changed + '\n' + changed, 'registry=https://user:private@example.com/', '[section]\n' + changed]) {
      await writeFile(user, raw)
      await expect(set()).rejects.toThrow()
      expect(await readFile(user, 'utf8')).toBe(raw)
    }
    for (const url of ['https://user:private@example.com/', 'https://host.tld/?token=private', 'https://host.tld/\na=true', 'file:///tmp/']) {
      await expect(set(url)).rejects.toThrow()
    }
  })

  test('sync uses the admin site, and doctor distinguishes effective project settings and authentication', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/api/v1/cli/dependency-sources') {
        res.end(JSON.stringify({ code: 0, data: { npmRegistry: target } }))
      } else {
        res.statusCode = req.url === '/-/ping' && !req.headers.authorization ? 401 : 404
        res.end()
      }
    })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    const cwd = process.cwd()
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Test server unavailable')
      const registry = 'http://127.0.0.1:' + address.port + '/'
      await writeFile(join(root, 'package.json'), '{}')
      const project = 'registry=' + registry + '\n@my:registry=https://packages.example/\n//packages.example/:_authToken=private'
      await writeFile(join(root, '.npmrc'), project)
      process.chdir(root)
      expect(await npmRegistryCommand('registry', ['sync'], { yes: true, registry })).toMatchObject({ target, changed: true })
      const status = await npmRegistryCommand('doctor', [], {})
      expect(status).toMatchObject({ userRegistry: target, registry, overridden: true, scopedRegistryCount: 1,
        ping: { status: 'auth-required', httpStatus: 401 } })
      expect(JSON.stringify(status)).not.toContain('private')
      expect(await readFile(join(root, '.npmrc'), 'utf8')).toBe(project)
    } finally {
      process.chdir(cwd)
      server.close()
    }
  }, 15000)
})
