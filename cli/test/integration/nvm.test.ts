import { expect, test } from 'bun:test'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { checked, runNative } from '../../src/astronhub/native-command'
import { astronhubHarness } from '../helpers/astronhub'

const { run, cleanup, temporaryProject } = astronhubHarness()
const windows = process.platform === 'win32'

test.skipIf(!windows)('node setup previews a version-pinned MSI without launching UAC or downloading the file', async () => {
  const fixture = await temporaryProject()
  let downloads = 0
  const site = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
    if (new URL(request.url).pathname !== '/api/v1/software/apps/nodejs') {
      downloads++
      return new Response(null, { status: 404 })
    }
    const pkg = { id: 9, format: 'MSI', status: 'PUBLISHED', targetArch: 'NOARCH',
      targetOs: 'WINDOWS', originalFullVersion: '24.99.99', byteSize: 12, sha256: 'b'.repeat(64) }
    return Response.json({ code: 0, data: { slug: 'nodejs', status: 'PUBLISHED',
      releases: [{ displayVersion: '24', packages: [pkg] }] } })
  } })
  cleanup.push(() => site.stop(true))
  const result = await run(['node', 'setup', '--dry-run', '24.99.99', '--from', 'software:nodejs', '--elevate', '--json'],
    fixture, { NVM_HOME: '', NVM_SYMLINK: '', PATH: dirname(Bun.which('node')!), ASTRONHUB_SKILL_REGISTRY: site.url.href })
  expect(result.stderr).toBe('')
  expect(JSON.parse(result.stdout)).toMatchObject({ installer: 'msi', fullVersion: '24.99.99', elevate: true,
    changed: false, dryRun: true, packageId: 9, requiresConfirmation: true })
  expect(downloads).toBe(0)
}, 30_000)

// Never run the developer's nvm or switch the real Node symlink, even on Windows CI.
async function fakeNvm(root: string): Promise<Record<string, string>> {
  const home = join(root, 'test nvm')
  await mkdir(home)
  if (windows) {
    // A physical file at NVM_SYMLINK is a conflict. Store the simulated version inside a real junction.
    await mkdir(join(home, 'target'))
    await symlink(join(home, 'target'), join(home, 'active'), 'junction')
    const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await checked(runNative, shell, ['-NoProfile', '-NonInteractive', '-Command', `
$ErrorActionPreference = 'Stop'
Add-Type -OutputAssembly $env:FIXTURE -OutputType ConsoleApplication -TypeDefinition @'
using System;
using System.IO;
public class Nvm {
  public static int Main(string[] args) {
    if (Environment.GetEnvironmentVariable("ASTRONHUB_TOKEN") != null) return 1;
    string link = Path.Combine(Environment.GetEnvironmentVariable("NVM_SYMLINK"), "version.txt");
    if (args[0] == "list") {
      string current = File.Exists(link) ? File.ReadAllText(link) : "22.14.0";
      foreach (string v in new[]{"22.14.0", "24.19.0"}) Console.WriteLine((current == v ? "  * " : "    ") + v);
    } else if (args[0] == "use") File.WriteAllText(link, args[1]);
    else return 1;
    return 0;
  }
}
'@`], { FIXTURE: join(home, 'nvm.exe') })
    return { NVM_HOME: home, NVM_SYMLINK: join(home, 'active') }
  }
  const bin = (v: string) => join(home, 'versions', 'node', `v${v}`, 'bin')
  for (const version of ['22.14.0', '24.19.0']) {
    await mkdir(bin(version), { recursive: true })
    await writeFile(join(bin(version), 'node'), `#!/bin/sh\necho v${version}\n`, { mode: 0o755 })
  }
  await mkdir(join(home, 'alias'))
  await writeFile(join(home, 'nvm.sh'), `
[ "$1" = --no-use ] && [ -z "$ASTRONHUB_TOKEN" ] || return 1
nvm() {
  case "$1" in
    use) export PATH="$NVM_DIR/versions/node/v$3/bin:$PATH" ;;
    alias) echo "$3" > "$NVM_DIR/alias/$2" ;;
    *) return 1 ;;
  esac
}`)
  return { NVM_DIR: home, NVM_BIN: bin('22.14.0') }
}

test('nvm commands are local, confirmation-gated and verify the selected version', async () => {
  const fixture = await temporaryProject()
  const env = await fakeNvm(fixture.root)
  let requests = 0
  const site = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() { requests++; return new Response('unexpected') } })
  cleanup.push(() => site.stop(true))
  const invoke = (...args: string[]) => run(['nvm', ...args, '--json'], fixture,
    { ...env, ASTRONHUB_SKILL_REGISTRY: site.url.href, ASTRONHUB_TOKEN: 'sk_fixture' })
  expect((await invoke('use', '24', '22')).code).toBe(5)
  expect((await invoke('use', '24')).code).toBe(5)
  expect(JSON.parse((await invoke('use', '--dry-run', '24', '--yes')).stdout)).toMatchObject({
    version: '24.19.0', currentVersion: '22.14.0', changed: false, requiresInstall: false
  })
  expect(JSON.parse((await invoke('list')).stdout).currentVersion).toBe('22.14.0')
  const result = await invoke('use', '24', '--yes')
  expect(result.stderr).toBe('')
  expect(JSON.parse(result.stdout)).toMatchObject({ version: '24.19.0', changed: true })
  expect(JSON.parse((await invoke('list')).stdout)).toMatchObject(windows
    ? { currentVersion: '24.19.0' } : { currentVersion: '22.14.0', defaultVersion: '24.19.0' })
  expect(requests).toBe(0)
}, 30_000)

test.skipIf(process.platform === 'darwin')('native Node installs hand off to nvm without fetching a system installer or creating a receipt', async () => {
  const fixture = await temporaryProject()
  const env = await fakeNvm(fixture.root)
  let downloads = 0
  let version = '24.19.0'
  const site = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
    const path = new URL(request.url).pathname
    if (path.endsWith('/download-sessions')) downloads++
    const slug = path.split('/').pop()
    if (!path.includes('/software/apps/')) return new Response(null, { status: 404 })
    const pkg = { id: 8, format: windows ? 'MSI' : 'DEB', status: 'PUBLISHED', targetArch: 'NOARCH',
      targetOs: windows ? 'WINDOWS' : 'LINUX', byteSize: 12, sha256: 'a'.repeat(64) }
    return Response.json({ code: 0, data: { slug, status: 'PUBLISHED', releases: [{ displayVersion: version, packages: [pkg] }] } })
  } })
  cleanup.push(() => site.stop(true))
  const invoke = (...args: string[]) => run([...args, '--json', '--quiet'], fixture,
    { ...env, ASTRONHUB_SKILL_REGISTRY: site.url.href })
  const ref = 'software:nodejs'
  expect(JSON.parse((await invoke('install', ref, '--dry-run')).stdout)).toMatchObject({
    installer: 'nvm', version, currentVersion: '22.14.0', changed: false
  })
  expect(JSON.parse((await invoke('install', ref, '--download-only', '--dry-run')).stdout).operation).toBe('download')
  expect(JSON.parse((await invoke('install', 'software:node-red', '--dry-run')).stdout).installer).toBe(windows ? 'msi' : 'deb')
  if (windows) expect((await invoke('install', ref, '--interactive')).code).toBe(5)
  expect(JSON.parse((await invoke('install', ref, '--package-id', '8', '--yes')).stdout)).toMatchObject({
    installer: 'nvm', version, changed: true
  })
  version = '24.20.0'
  const missing = await invoke('install', 'software:node', '--yes')
  expect(missing.code).toBe(6)
  expect(JSON.parse(missing.stderr).details.next).toBe('xthub nvm use 24.20.0 --yes')
  expect(JSON.parse((await invoke('list')).stdout).items).toEqual([])
  expect(downloads).toBe(0)
}, 30_000)
