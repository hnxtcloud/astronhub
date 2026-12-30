import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { astronhubHarness } from '../helpers/astronhub'
import { fingerprint, saveReceipt } from '../../src/astronhub/software-store'

const { cleanup, run, temporaryProject } = astronhubHarness()
const ref = 'software:plan-fixture'
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

async function catalogFixture() {
  const project = await temporaryProject()
  const bytes = zipSync({ 'data.txt': strToU8('test') })
  // Non-executable bytes even for Windows installer metadata/repair previews.
  const pkg = {
    id: 4, format: 'ZIP', targetArch: 'NOARCH', status: 'PUBLISHED', originalFullVersion: '1.0.0',
    targetOs: process.platform === 'win32' ? 'WINDOWS' : process.platform === 'darwin' ? 'MACOS' : 'LINUX',
    byteSize: bytes.length, sha256: sha(bytes), installer: '', productKey: ''
  }
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      const ok = (data: unknown) => Response.json({ code: 0, data })
      if (path.endsWith('/software/apps/plan-fixture')) return ok({
        slug: 'plan-fixture', status: 'PUBLISHED', releases: [{ displayVersion: '1.0.0', packages: [pkg] }]
      })
      if (path.endsWith('/download-sessions')) return ok({ sessionId: 'test' })
      if (path.endsWith('/downloads/test')) return new Response(new Uint8Array(bytes))
      return new Response(null, { status: 404 })
    }
  })
  cleanup.push(() => server.stop(true))
  const site = server.url.origin
  const invoke = (action: string, ...flags: string[]) =>
    run([action, ref, '--json', ...flags], project, { ASTRONHUB_SKILL_REGISTRY: site })
  const success = async (action: string, ...flags: string[]) => {
    const result = await invoke(action, ...flags)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    return JSON.parse(result.stdout)
  }
  return { site, project, pkg, bytes, invoke, success }
}

test('software confirmations bind the exact site, package, action and local installation', async () => {
  const { site, pkg, invoke, success } = await catalogFixture()
  const plan = await success('install', '--package-id', '4', '--dry-run')
  expect(plan.planSha256).toMatch(/^[a-f0-9]{64}$/)
  const guard = ['--expect-plan-sha256', plan.planSha256]
  expect((await invoke('install', ...guard, '--registry', site + '/other')).code).toBe(6)
  expect((await invoke('install', ...guard, '--download-only')).code).toBe(6)
  const original = pkg.sha256
  pkg.sha256 = '0'.repeat(64)
  expect(JSON.parse((await invoke('install', ...guard)).stderr).code).toBe('STALE_PLAN')
  pkg.sha256 = original
  const installed = await success('install', '--package-id', '4', ...guard)
  expect(installed.instanceId).toBe(plan.instanceId)
  expect(installed.revision).not.toBe(plan.revision)
  expect((await invoke('install', ...guard)).code).toBe(6)
  expect(JSON.parse((await invoke('repair', '--dry-run')).stderr).code).toBe('UNSUPPORTED')
  const remove = await success('uninstall', '--dry-run')
  expect(remove.revision).toBe(installed.revision)
  const path = join(installed.path, 'data.txt')
  await writeFile(path, 'changed')
  expect((await invoke('uninstall', '--expect-plan-sha256', remove.planSha256)).code).toBe(6)
  expect(await readFile(path, 'utf8')).toBe('changed')
  await writeFile(path, 'test')
  const removed = await success('uninstall', '--expect-plan-sha256', remove.planSha256)
  expect(removed).toMatchObject({ changed: true, revision: plan.revision, instanceId: plan.instanceId })
}, 60_000)

test.skipIf(process.platform !== 'win32')('MSI elevation is opt-in, desktop only and bound to its preview', async () => {
  const { pkg, invoke, success } = await catalogFixture()
  expect((await invoke('install', '--elevate', '--dry-run')).code).toBe(5)
  pkg.format = 'MSI'
  const ordinary = await success('install', '--dry-run')
  const plan = await success('install', '--elevate', '--dry-run')
  expect(plan).toMatchObject({ changed: false, elevate: true, installer: 'msi', requiresConfirmation: true })
  expect(plan.planSha256).not.toBe(ordinary.planSha256)
  expect((await invoke('install', '--elevate')).code).toBe(5)
  for (const mode of ['--interactive', '--non-interactive', '--download-only']) {
    expect((await invoke('install', '--elevate', '--dry-run', mode)).code).toBe(5)
  }
  const stale = await invoke('install', '--elevate', '--dry-run', '--expect-plan-sha256', ordinary.planSha256)
  expect(JSON.parse(stale.stderr).code).toBe('STALE_PLAN')
}, 30_000)

test('software info limits undeclared EXEs and rejects untrusted installer identities', async () => {
  const { pkg, success } = await catalogFixture()
  const info = async () => (await success('info')).detail.releases[0].packages[0]
  pkg.format = 'EXE'
  expect(await info()).toMatchObject({ installer: null, productKey: null, supportedModes: ['download-only'] })
  pkg.installer = 'INNO'
  pkg.productKey = '../wrong'
  expect(await info()).toMatchObject({ installer: null, productKey: null, supportedModes: ['download-only'] })
  pkg.productKey = 'fixture_is1'
  expect(await info()).toMatchObject({ installer: 'inno', productKey: 'fixture_is1',
    supportedModes: ['download-only', 'unattended', 'interactive'] })
  pkg.format = 'MSI'
  expect(await info()).toMatchObject({ installer: 'msi', productKey: null })
}, 30_000)

test.skipIf(process.platform !== 'win32')('Windows repair pins the retained installer and rejects changed catalog or local bytes', async () => {
  const { site, project, pkg, bytes, invoke, success } = await catalogFixture()
  pkg.format = 'EXE'
  expect((await invoke('install', '--non-interactive', '--installer', 'portable', '--dry-run')).code).toBe(5)
  pkg.installer = 'nsis'
  pkg.productKey = 'xthub-fixture-not-installed-20261228'
  const plan = await success('install', '--dry-run')
  expect(plan).toMatchObject({ scope: 'machine', installer: 'nsis', productKey: pkg.productKey })
  const directory = join(project.home, '.astronhub', 'software', sha(site), 'plan-fixture')
  const app = join(directory, 'app')
  const file = join(app, 'installer.exe')
  await mkdir(app, { recursive: true })
  await writeFile(file, bytes)
  await saveReceipt(directory, {
    site, coordinate: ref, version: '1.0.0', sha256: pkg.sha256, packageId: 4, installer: 'nsis',
    fingerprint: await fingerprint(app), installedAt: new Date().toISOString(),
    native: { format: 'EXE', id: pkg.productKey, version: '1.0.0', installer: 'nsis' }
  })
  const repair = await success('repair', '--dry-run')
  expect(repair).toMatchObject({ repairScope: 'native-reinstall', requiresConfirmation: true, installer: 'nsis',
    version: '1.0.0', packageId: 4, sha256: pkg.sha256, changed: false, instanceId: plan.instanceId })
  pkg.sha256 = '0'.repeat(64)
  expect((await invoke('repair', '--dry-run')).code).toBe(6)
  pkg.sha256 = sha(bytes)
  await writeFile(file, 'modified')
  expect((await invoke('repair', '--dry-run')).code).toBe(6)
  expect(await readFile(file, 'utf8')).toBe('modified')
}, 60_000)
