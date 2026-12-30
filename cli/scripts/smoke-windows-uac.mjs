// Interactive smoke test. This database contains product metadata only, with
// no action sequence, files, custom actions or registration instructions.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const mode = process.argv[2] ?? '--preview'
assert.equal(process.platform, 'win32')
assert(['--preview', '--simulate-cancel', '--simulate-allow', '--cancel', '--allow'].includes(mode))
const run = promisify(execFile)
const cli = fileURLToPath(new URL('../dist/xthub-cli/bin/xthub.mjs', import.meta.url))
const root = await mkdtemp(join(tmpdir(), 'xthub UAC '))
const system = join(process.env.SystemRoot, 'System32')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(SystemRoot|windir|SystemDrive|TEMP|TMP|ProgramData|ProgramFiles|USERNAME|USERDOMAIN|ComSpec)$/i.test(key)))
Object.assign(env, { Path: system, ASTRONHUB_HOME: root, USERPROFILE: root, HOME: root, APPDATA: root, LOCALAPPDATA: root })
const options = { cwd: root, env, windowsHide: true }
const server = createServer()
try {
  const file = join(root, 'metadata.msi')
  const create = [
    "$ErrorActionPreference = 'Stop'",
    '$installer = New-Object -ComObject WindowsInstaller.Installer',
    '$db = $installer.OpenDatabase($env:PACKAGE_FILE, 3)',
    "$view = $db.OpenView('CREATE TABLE `Property` (`Property` CHAR(72) NOT NULL, `Value` CHAR(0) NOT NULL PRIMARY KEY `Property`)')",
    '$view.Execute()', '$view.Close()',
    "$view = $db.OpenView(\"INSERT INTO Property (Property,Value) VALUES ('ProductCode','{5F90A37E-EA78-4D18-A0F6-D0ED9E989C62}')\")",
    '$view.Execute()', '$view.Close()',
    "$view = $db.OpenView(\"INSERT INTO Property (Property,Value) VALUES ('ProductVersion','24.0.0')\")",
    '$view.Execute()', '$view.Close()', '$db.Commit()'
  ].join('\n')
  await run(join(system, 'WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', create],
    { ...options, env: { ...env, PACKAGE_FILE: file } })
  const bytes = await readFile(file)
  const pkg = { id: 1, targetOs: 'WINDOWS', targetArch: 'NOARCH', status: 'PUBLISHED', format: 'MSI',
    byteSize: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), originalFullVersion: '24.0.0' }
  let downloads = 0
  server.on('request', (req, res) => {
    const ok = data => res.end(JSON.stringify({ code: 0, data }))
    if (req.url.endsWith('/software/apps/node')) return ok({ slug: 'node', status: 'PUBLISHED',
      releases: [{ displayVersion: '24', packages: [pkg] }] })
    if (req.url.endsWith('/download-sessions')) return ok({ sessionId: 'test' })
    if (req.url.endsWith('/downloads/test')) { downloads++; return res.end(bytes) }
    res.writeHead(404).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const site = 'http://127.0.0.1:' + server.address().port
  const args = [cli, 'node', 'setup', '24', '--registry', site, '--elevate', '--quiet', '--json']
  const preview = async () => JSON.parse((await run(process.execPath, [...args, '--dry-run'], options)).stdout)
  const plan = await preview()
  assert.equal(plan.installer, 'msi')
  assert.equal(plan.elevate, true)
  assert.equal(downloads, 0)
  console.log('MSI preview passed. No downloads or UAC during preview.')
  if (mode !== '--preview') {
    const prefix = []
    if (mode.startsWith('--simulate-')) {
      // Keep the real download, MSI identity, verification and receipt lifecycle.
      // Replace only the final ShellExecute call in the test child.
      const preload = `
        import cp from 'node:child_process'
        import { syncBuiltinESMExports } from 'node:module'
        const spawn = cp.spawn
        cp.spawn = (exe, args, options) => {
          if (options?.env?.XTHUB_MSI) {
            const script = args.at(-1)
            if (!script.includes("Verb = 'runas'") || !script.includes('/qn /norestart')) throw Error('Unexpected UAC command')
            const noPrompt = script.replace("Verb = 'runas'", "Verb = 'open'")
            const simulate = ${mode === '--simulate-cancel'}
              ? noPrompt.replace('$child = [Diagnostics.Process]::Start($start)', "throw [ComponentModel.Win32Exception]::new(1223)")
              : noPrompt
            if (simulate.includes('runas')) throw Error('Refusing real UAC in simulation')
            args = [...args.slice(0, -1), simulate]
          }
          return spawn(exe, args, options)
        }
        syncBuiltinESMExports()
      `
      prefix.push('--import', 'data:text/javascript,' + encodeURIComponent(preload))
      console.log('Simulating consent at the process start boundary:', mode)
    } else console.log(mode === '--cancel' ? 'Decline Windows Installer in UAC.' : 'Approve Windows Installer in UAC.')
    const result = await run(process.execPath, [...prefix, ...args, '--yes', '--expect-plan-sha256', plan.planSha256], options).catch(error => error)
    const failure = JSON.parse(result.stderr)
    assert.equal(downloads, 1)
    if (mode.endsWith('cancel')) {
      assert.equal(failure.code, 'UAC_CANCELLED', failure.message)
      assert.equal(failure.details.nativeExitCode, 1223)
      assert.equal((await preview()).planSha256, plan.planSha256)
      console.log('Cancelled. Original installation state verified, retry is available.')
    } else {
      assert.equal(failure.message, 'Windows Installer failed')
      assert([1620, 1627, 1603, 1619].includes(failure.details.nativeExitCode), result.stderr)
      console.log('Windows Installer launched and rejected the metadata-only fixture:', failure.details.nativeExitCode)
    }
  }
} finally {
  server.close()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
