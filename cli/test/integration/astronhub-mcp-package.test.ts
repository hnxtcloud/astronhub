import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { lstat, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { strToU8, zipSync } from 'fflate'
import { pack } from 'tar-stream'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject, entry, runtime } = astronhubHarness()
const platform = process.platform + '-' + process.arch
const path = '/api/v1/mcp-servers/team/demo/'
const ref = 'mcp:@team/demo'

async function npm(name: string, dependencies?: Record<string, string>) {
  const archive = pack()
  archive.entry({ name: 'package/package.json' }, JSON.stringify({ name, version: '1.0.0', dependencies,
    bin: { demo: 'main.js' }, scripts: { install: 'exit 1' } }))
  archive.entry({ name: 'package/main.js' }, 'throw Error("do not execute")')
  archive.finalize()
  const chunks: Buffer[] = []
  for await (const chunk of archive) {
    if (!Buffer.isBuffer(chunk)) throw new Error('Expected binary tar chunk')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function asset(bytes: Uint8Array, fileName: string, name: string, version = '1.0.0') {
  return { bytes, file: { name, version, fileName, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }
}

async function registry(kind: string, entrypoint: string, packages: ReturnType<typeof asset>[]) {
  const fixture = await temporaryProject()
  const downloads: string[] = []
  const localPackage = { kind, entrypoint, files: packages.map(p => p.file), supportedPlatforms: [platform] }
  const data = { revision: 1, localPackage, profiles: [{ profileKey: 'local', transportType: 'STDIO',
    configurationAvailable: false, commandTemplate: 'xthub-local-package' }] }
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const url = new URL(req.url).pathname
    if (req.headers.get('Authorization') !== 'Bearer test-token') return new Response(null, { status: 401 })
    if (url === path + 'connection-profiles') return Response.json({ code: 0, data })
    const file = packages.find(p => url === path + 'packages/' + data.revision + '/' + p.file.sha256)
    if (!file) return new Response('', { status: 404 })
    downloads.push(file.file.fileName)
    return new Response(new Uint8Array(file.bytes))
  } })
  cleanup.push(() => server.stop(true))
  const config = join(fixture.cwd, '.mcp.json')
  const execute = (...args: string[]) => run([...args, '-a', 'claude-code', '--registry', server.url.href, '--json'],
    fixture, { ASTRONHUB_TOKEN: 'test-token' })
  const success = async (...args: string[]) => {
    const result = await execute(...args)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    return JSON.parse(result.stdout)
  }
  return { execute, success, config, data, localPackage, downloads, fixture, site: server.url.origin }
}

test('local MCP downloads verified npm tar and tgz files, repairs and removes an isolated release', async () => {
  const main = asset(await npm('@demo/mcp', { '@demo/runtime': '^1' }), 'app.tar', '@demo/mcp')
  const dependency = asset(gzipSync(await npm('@demo/runtime')), '@demo-runtime.tgz', '@demo/runtime')
  const { data, downloads, config, execute, success, localPackage } = await registry('NPM', 'main.js', [main, dependency])
  localPackage.supportedPlatforms = ['unsupported']
  expect((await execute('install', ref, '--yes')).code).toBe(6)
  localPackage.supportedPlatforms = [platform]
  const plan = await success('install', ref + '@1', '--dry-run')
  expect(plan.connection.command).toBe('node')
  const installed = plan.localPackage.path
  expect(downloads).toEqual([])
  expect(await Bun.file(config).exists()).toBeFalse()
  dependency.bytes[2] = 0
  expect((await execute('install', ref, '--yes')).code).toBe(6)
  expect(await Bun.file(config).exists()).toBeFalse()
  dependency.bytes[2] = 8
  downloads.length = 0
  await success('install', ref, '--yes', '--expect-plan-sha256', plan.planSha256)
  expect(downloads).toEqual(['app.tar', '@demo-runtime.tgz'])
  expect(await Bun.file(join(installed, 'node_modules', '@demo', 'runtime', 'main.js')).exists()).toBeTrue()
  expect(JSON.parse(await readFile(config, 'utf8')).mcpServers['team--demo']).toEqual(plan.connection)
  expect((await success('install', ref, '--yes')).changed).toBeFalse()
  await rm(installed, { recursive: true })
  await success('repair', ref, '--yes')
  expect((await lstat(installed)).isDirectory()).toBeTrue()
  data.revision++
  const updated = await success('update', ref, '--yes')
  expect(updated.localPackage.path).not.toBe(installed)
  expect(await Bun.file(plan.connection.args[0]).exists()).toBeFalse()
  await success('uninstall', ref, '--yes')
  expect(await Bun.file(join(updated.localPackage.path, 'package', 'main.js')).exists()).toBeFalse()
  expect(JSON.parse(await readFile(config, 'utf8')).mcpServers).toEqual({})
}, 60_000)

test('native MCP only installs a relative ZIP entry, protects modifications and never executes it', async () => {
  const binary = asset(zipSync({ 'bin/demo': strToU8('native fixture') }), 'demo.zip', 'demo')
  const { success, execute, localPackage, downloads } = await registry('NATIVE', '../demo', [binary])
  expect((await execute('install', ref, '--yes')).code).toBe(6)
  expect(downloads).toEqual([])
  localPackage.entrypoint = 'bin/demo'
  const plan = await success('install', ref, '--dry-run')
  await success('install', ref, '--yes')
  expect(await readFile(plan.connection.command, 'utf8')).toBe('native fixture')
  await writeFile(plan.connection.command, 'modified')
  expect((await execute('uninstall', ref, '--yes')).code).toBe(6)
  expect(await readFile(plan.connection.command, 'utf8')).toBe('modified')
}, 30_000)

function wheel(name: string, requires = '') {
  const dir = name + '-1.0.0.dist-info/'
  const contents = {
    [name + '.py']: 'def main(): return 0\n',
    [dir + 'METADATA']: 'Metadata-Version: 2.1\nName: ' + name + '\nVersion: 1.0.0\n' + requires + '\n',
    [dir + 'WHEEL']: 'Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
    [dir + 'entry_points.txt']: '[console_scripts]\n' + name + ' = ' + name + ':main\n'
  }
  const record = [...Object.keys(contents), dir + 'RECORD'].map(key => key + ',,\n').join('')
  const files = { ...contents, [dir + 'RECORD']: record }
  return asset(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))), name + '-1.0.0-py3-none-any.whl', name)
}

test('MCP wheel rejects direct URL requirements without starting pip', async () => {
  const { execute, config } = await registry('WHEEL', 'demo', [wheel('demo', 'Requires-Dist: runtime\n @ https://example.invalid/runtime.whl')])
  expect((await execute('install', ref, '--yes')).code).toBe(6)
  expect(await Bun.file(config).exists()).toBeFalse()
}, 15_000)

test.skipIf(!process.env.XTHUB_TEST_PIP)('MCP wheel resolves only supplied wheels', async () => {
  const { success } = await registry('WHEEL', 'demo', [wheel('demo', 'Requires-Dist: runtime (>=1)'), wheel('runtime')])
  const plan = await success('install', ref, '--yes')
  expect(await Bun.file(join(plan.localPackage.path, 'runtime.py')).exists()).toBeTrue()
  await success('uninstall', ref, '--yes')
}, 60_000)

test.skipIf(!process.env.XTHUB_TEST_DBX)('isolated DBX Windows installation from the original npm packages', async () => {
  const root = process.env.XTHUB_TEST_DBX!
  const launcher = 'dbx-app-mcp-server-0.4.142.tgz'
  const runtime = '@dbx-app-mcp-win32-x64-0.4.142.tgz'
  const { success, config } = await registry('NPM', 'bin/dbx-mcp-server.js', [
    asset(await readFile(join(root, launcher)), launcher, '@dbx-app/mcp-server', '0.4.142'),
    asset(await readFile(join(root, runtime)), runtime, '@dbx-app/mcp-win32-x64', '0.4.142')
  ])
  const result = await success('install', ref, '--yes')
  const server = JSON.parse(await readFile(config, 'utf8')).mcpServers['team--demo']
  expect(server.command).toBe('node')
  expect(await Bun.file(server.args[0]).exists()).toBeTrue()
  const exe = join(result.localPackage.path, 'node_modules', '@dbx-app', 'mcp-win32-x64', 'bin', 'dbx-mcp.exe')
  expect((await lstat(exe)).size).toBeGreaterThan(1_000_000)
  await success('uninstall', ref, '--yes')
  expect(await Bun.file(exe).exists()).toBeFalse()
}, 90_000)

test('browser bridge requires the approved site, target and revision before writing the configuration', async () => {
  const { config, fixture, downloads, site } = await registry('NPM', 'main.js', [
    asset(await npm('demo'), 'demo.tar', 'demo')
  ])
  const child = Bun.spawn([runtime, entry, 'mcp', 'bridge', '@team/demo@1', '--registry', site,
    '--agent', 'claude-code', '--yes'], {
    cwd: fixture.cwd, stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, ASTRONHUB_TOKEN: 'test-token', ASTRONHUB_HOME: join(fixture.home, '.astronhub') }
  })
  cleanup.push(async () => { if (child.exitCode == null) child.kill(); await child.exited })
  const log = child.stderr.getReader()
  let ready = ''
  while (!ready.includes('Ready for one local MCP installation')) {
    const chunk = await log.read()
    if (chunk.done) throw new Error('Bridge stopped before startup: ' + ready)
    ready += new TextDecoder().decode(chunk.value)
  }
  const send = (origin: string, agent: string, coordinate: string) => fetch('http://localhost:47836/mcp/install', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ site, agent, coordinate })
  })
  expect((await send('https://other.invalid', 'claude-code', ref + '@1')).status).toBe(403)
  expect((await send(site, 'codex', ref + '@1')).status).toBe(403)
  expect((await send(site, 'claude-code', ref + '@2')).status).toBe(403)
  expect(downloads).toEqual([])
  expect((await send(site, 'claude-code', ref + '@1')).status).toBe(204)
  expect(await child.exited).toBe(0)
  expect(downloads).toEqual(['demo.tar'])
  expect(JSON.parse(await readFile(config, 'utf8')).mcpServers['team--demo'].command).toBe('node')
}, 30_000)

test('bundled Node ZIP keeps private OCR files separate from immutable installations', async () => {
  const script = 'ocr-mcp-node/dist/ocr-mcp.mjs'
  const bytes = zipSync({ [script]: strToU8('throw Error("never executed by installer")'),
    'ocr-mcp-node/.env.example': strToU8('OCR_BASE_URL=https://example.invalid') })
  const { success, config, data, downloads } = await registry('NODE_ZIP', script, [asset(bytes, 'ocr.zip', 'ocr')])
  const plan = await success('install', ref, '--dry-run')
  const dir = plan.localPackage.configDir
  expect(plan.connection.env.OCR_CONFIG_DIR).toBe(dir)
  expect(downloads).toHaveLength(0)
  expect(await Bun.file(join(dir, '.env')).exists()).toBeFalse()
  await success('install', ref, '--yes')
  const server = JSON.parse(await readFile(config, 'utf8')).mcpServers['team--demo']
  expect(server.command).toBe('node')
  expect(server.args).toEqual([join(plan.localPackage.path, script)])
  expect(await readFile(join(dir, '.env'), 'utf8')).toBe('OCR_API_KEY=\n')
  await writeFile(join(dir, '.env'), 'OCR_API_KEY=local-test')
  await writeFile(join(dir, 'input', 'note.txt'), 'keep')
  data.revision++
  const updated = await success('update', ref, '--yes')
  expect(updated.localPackage.configDir).toBe(dir)
  expect(updated.localPackage.path).not.toBe(plan.localPackage.path)
  expect(await readFile(config, 'utf8')).not.toContain('local-test')
  await success('uninstall', ref, '--yes')
  expect(await readFile(join(dir, '.env'), 'utf8')).toBe('OCR_API_KEY=local-test')
  expect(await readFile(join(dir, 'input', 'note.txt'), 'utf8')).toBe('keep')
}, 30_000)

test.skipIf(!process.env.XTHUB_TEST_OCR_ZIP)('installed offline OCR bundle lists its five stdio tools without credentials', async () => {
  const archive = await readFile(process.env.XTHUB_TEST_OCR_ZIP!)
  const { config, success, fixture } = await registry('NODE_ZIP', 'ocr-mcp-node/dist/ocr-mcp.mjs',
    [asset(archive, 'ocr-mcp-node.zip', 'ocr-mcp-node')])
  await success('install', ref, '--yes')
  const server = JSON.parse(await readFile(config, 'utf8')).mcpServers['team--demo']
  const child = Bun.spawn([server.command, ...server.args], { cwd: fixture.cwd,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...server.env },
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  cleanup.push(() => { if (child.exitCode === null) child.kill() })
  const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {},
    clientInfo: { name: 'xthub-test', version: '1' } } })
  const reader = child.stdout.getReader()
  let output = ''
  async function response() {
    while (!output.includes('\n')) {
      const chunk = await reader.read()
      if (chunk.done) throw Error('Unexpected end of MCP output')
      output += new TextDecoder().decode(chunk.value)
    }
    const i = output.indexOf('\n')
    const result = JSON.parse(output.slice(0, i)).result
    output = output.slice(i + 1)
    return result
  }
  expect((await response()).serverInfo.name).toBe('intranet-ocr-node')
  send({ method: 'notifications/initialized' })
  send({ id: 2, method: 'tools/list', params: {} })
  expect((await response()).tools.map((tool: { name: string }) => tool.name).sort()).toEqual([
    'ocr_export', 'ocr_get_result', 'ocr_get_task', 'ocr_health_check', 'ocr_parse_document'
  ])
  child.stdin.end()
  await child.exited
  await success('uninstall', ref, '--yes')
}, 30_000)
