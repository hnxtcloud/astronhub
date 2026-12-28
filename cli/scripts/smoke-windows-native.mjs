// Operator-built fixtures only. See docs/37-windows-acceptance.md before running.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const cli = fileURLToPath(new URL('../dist/xthub-cli/bin/xthub.mjs', import.meta.url))
const digest = value => createHash('sha256').update(value).digest('hex')
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const system = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(SystemRoot|windir|SystemDrive|TEMP|TMP|LOCALAPPDATA|APPDATA|ProgramData|ProgramFiles|ProgramFiles\(x86\)|CommonProgramFiles|USERPROFILE|USERNAME|USERDOMAIN|ComSpec|HOMEDRIVE|HOMEPATH|ALLUSERSPROFILE)$/i.test(key)))
const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

function readWindows(command, params = {}) {
  const output = execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " + command],
  { env: { ...system, ...params }, encoding: 'utf8', windowsHide: true, timeout: 30000 })
  return JSON.parse(output)
}

// All PowerShell operations are reads. Only the packaged CLI may modify the fixture product.
const vmCheck = `
$model = (Get-CimInstance -ClassName Win32_ComputerSystem).Model
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
@{
  vm = $model -match '^(Virtual Machine|VMware Virtual Platform|VirtualBox|KVM|QEMU|Standard PC .+)$'
  admin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  offline = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' }).Count -eq 0
} | ConvertTo-Json -Compress`

const readMsi = `
$installer = New-Object -ComObject WindowsInstaller.Installer
$db = $installer.OpenDatabase($env:FILE, 0)
$view = $db.OpenView('SELECT Property, Value FROM Property')
$view.Execute()
$props = @{}
while ($row = $view.Fetch()) { $props[$row.StringData(1)] = $row.StringData(2) }
$view.Close()
$view = $db.OpenView('SELECT \`UpgradeCode\` FROM \`Upgrade\`')
$view.Execute()
$families = @()
while ($row = $view.Fetch()) { $families += $row.StringData(1) }
$view.Close()
@{ name=$props.ProductName; version=$props.ProductVersion; code=$props.ProductCode
   family=$props.UpgradeCode; families=$families } | ConvertTo-Json -Compress`

const readProducts = String.raw`
$registered = @()
$related = @()
$products = @()
if ($env:FORMAT -eq 'MSI') {
  $installer = New-Object -ComObject WindowsInstaller.Installer
  foreach ($product in $installer.RelatedProducts($env:FAMILY)) { $related += [string]$product }
}
foreach ($id in $env:IDS.Split(';')) {
  if ($env:FORMAT -eq 'MSI') {
    $state = $installer.ProductState($id)
    if ($state -eq 5) { $products += @{id=$id; version=$installer.ProductInfo($id, 'VersionString')} }
    elseif ($state -ne -1) { throw 'Unexpected existing MSI product state' }
  }
  foreach ($root in 'HKCU:\Software','HKLM:\Software','HKCU:\Software\WOW6432Node','HKLM:\Software\WOW6432Node') {
    $key = $root + '\Microsoft\Windows\CurrentVersion\Uninstall\' + $id
    if (Test-Path -LiteralPath $key) {
      $value = Get-ItemProperty -LiteralPath $key
      $registered += @{id=$id; name=$value.DisplayName; version=$value.DisplayVersion; remove=$value.UninstallString}
    }
  }
}
@{ registered=$registered; related=$related; products=$products } | ConvertTo-Json -Depth 4 -Compress`

function plain(path, directory = false) {
  const stat = lstatSync(path)
  assert(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1, 'Unexpected link or file type')
  assert.equal(realpathSync.native(path).toLowerCase(), path.toLowerCase(), 'Unexpected redirected path')
}

function fixtures(dir, manifest, preview) {
  const { fixtureId, installer, sha256, productCodes } = manifest
  assert(typeof fixtureId === 'string' && uuid.test(fixtureId))
  assert(['msi', 'inno', 'nsis'].includes(installer))
  const name = 'astronhub-smoke-' + fixtureId
  const format = installer === 'msi' ? 'MSI' : 'EXE'
  const family = '{' + fixtureId.toUpperCase() + '}'
  const key = name + (installer === 'inno' ? '_is1' : '')
  assert(Array.isArray(sha256) && sha256.length === 2 && sha256[0] !== sha256[1])
  if (format === 'MSI') {
    assert(Array.isArray(productCodes) && productCodes.length === 2)
    assert.equal(new Set([...productCodes, family]).size, 3)
    for (const id of productCodes) {
      assert(typeof id === 'string' && id === id.toUpperCase() && /^\{[^{}]+\}$/.test(id) &&
        uuid.test(id.slice(1, -1).toLowerCase()))
    }
  }
  const pair = [1, 2].map(index => {
    const id = format === 'MSI' ? productCodes[index - 1] : key
    const file = join(dir, 'v' + index + '.' + format.toLowerCase())
    const version = index + '.0.0'
    if (!preview) plain(file)
    const bytes = preview ? Buffer.from('simulation-' + index) : readFileSync(file)
    assert(bytes.length && digest(bytes) === sha256[index - 1], 'Fixture SHA-256 mismatch')
    if (!preview && format === 'MSI') {
      const properties = readWindows(readMsi, { FILE: file })
      assert.equal(properties.name, name)
      assert.equal(properties.code, id)
      assert.equal(properties.version, version)
      assert.equal(properties.family, family)
      assert(properties.families.length && properties.families.every(code => code === family),
        'MSI must target only the test upgrade family')
    }
    return { id, version, bytes, index, hash: sha256[index - 1] }
  })
  return { name, format, installer, family, key, pair }
}

function verifyProducts(fixture, actual, expected) {
  const { name, format } = fixture
  assert.deepEqual(actual.related, format === 'MSI' && expected ? [expected.id] : [], 'MSI family collision')
  assert.deepEqual(actual.products, format === 'MSI' && expected
    ? [{ id: expected.id, version: expected.version }] : [], 'Unexpected MSI installation')
  assert.equal(actual.registered.length, expected ? 1 : 0, 'Unexpected uninstall registration')
  if (!expected) return
  const record = actual.registered[0]
  assert.equal(record.id, expected.id)
  assert.equal(record.name, name)
  assert.equal(record.version, expected.version)
}

function verifyMachine(fixture, expected, receipt) {
  const { format, family, name, installer, pair } = fixture
  const installDir = join(process.env.ProgramFiles, name)
  const ids = [...new Set(pair.map(pkg => pkg.id))]
  const actual = readWindows(readProducts, { FORMAT: format, FAMILY: family, IDS: ids.join(';') })
  verifyProducts(fixture, actual, expected)
  if (!expected) {
    assert(!lstatSync(installDir, { throwIfNoEntry: false }), 'Fixture directory already exists')
    return
  }
  plain(installDir, true)
  const marker = join(installDir, 'version.txt')
  plain(marker)
  assert.equal(readFileSync(marker, 'utf8').trim(), expected.version)
  if (format === 'MSI') {
    assert.equal(receipt.native.family, family)
  } else {
    const file = join(installDir, installer === 'inno' ? 'unins000.exe' : 'uninstall.exe')
    const registered = actual.registered[0].remove.trim().replace(/^"([^"]+)"$/, '$1')
    assert.equal(registered.toLowerCase(), file.toLowerCase(), 'Unexpected uninstaller path or arguments')
    plain(file)
    assert.equal(digest(readFileSync(file)), receipt.uninstallHash, 'Uninstaller changed')
  }
}

async function smoke(fixture, preview) {
  const { name, format, installer, key, pair } = fixture
  const ref = 'software:' + name
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'ah-smoke-')))
  let home = join(temp, 'home')
  let current = pair[0]
  let downloads = 0
  let authorized = false
  const token = randomUUID()
  const server = createServer((req, res) => {
    const reply = data => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ code: 0, data }))
    }
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    if (req.method === 'GET' && req.url === '/api/v1/software/apps/' + name) {
      return reply({ slug: name, status: 'PUBLISHED', releases: [{ displayVersion: current.version, packages: [{
        id: current.index, status: 'PUBLISHED', format, targetOs: 'WINDOWS', targetArch: 'X86_64',
        byteSize: current.bytes.length, sha256: current.hash, originalFullVersion: current.version,
        ...(format === 'EXE' ? { installer, productKey: key } : {})
      }] }] })
    }
    if (req.method === 'POST' && req.url === '/api/v1/software/packages/' + current.index + '/download-sessions') {
      downloads++
      if (!preview && authorized) return reply({ sessionId: 'test' })
    }
    if (!preview && authorized && req.method === 'GET' && req.url === '/api/v1/software/downloads/test') {
      authorized = false
      return res.end(current.bytes)
    }
    res.writeHead(404).end()
  })
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
  const site = 'http://127.0.0.1:' + server.address().port
  const directory = () => join(home, 'software', digest(site), name)
  async function run(...args) {
    if (preview) assert(['info', 'install'].includes(args[0]) && !args.includes('--yes'))
    const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args, '--json', '--quiet'], {
      cwd: temp, timeout: 300000, windowsHide: true,
      env: { ...system, ASTRONHUB_HOME: home, ASTRONHUB_TOKEN: token, ASTRONHUB_SKILL_REGISTRY: site }
    })
    return JSON.parse(stdout)
  }
  async function confirm(action, plan, ...flags) {
    assert.equal(plan.dryRun, true)
    assert.match(plan.planSha256, /^[a-f0-9]{64}$/)
    const result = await run(action, ref, '--expect-plan-sha256', plan.planSha256, ...flags)
    assert.equal(result.instanceId, plan.instanceId)
    assert.equal(result.planSha256, plan.planSha256)
    assert.notEqual(result.revision, plan.revision)
    return result
  }
  function verify(expected) {
    const dir = directory()
    const receiptPath = join(dir, 'receipt.json')
    const binary = join(dir, 'app', 'installer.' + format.toLowerCase())
    plain(dir, true)
    plain(receiptPath)
    plain(binary)
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
    assert.equal(receipt.site, site)
    assert.equal(receipt.coordinate, ref)
    assert.equal(receipt.version, expected.version)
    assert.equal(receipt.packageId, expected.index)
    assert.equal(receipt.installer, installer)
    assert.equal(receipt.sha256, expected.hash)
    assert.equal(digest(readFileSync(binary)), expected.hash)
    assert.equal(receipt.native.format, format)
    assert.equal(receipt.native.id, expected.id)
    assert.equal(receipt.native.version, expected.version)
    if (format === 'EXE') assert.equal(receipt.native.installer, installer)
    verifyMachine(fixture, expected, receipt)
    return receipt
  }
  async function status(expected) {
    const items = (await run('list')).items.filter(item => item.coordinate === ref)
    assert.deepEqual(items.map(item => item.status), expected ? [expected] : [])
  }
  async function remove() {
    verify(current)
    const plan = await run('uninstall', ref, '--dry-run')
    assert.equal(plan.changed, false)
    assert.equal(plan.requiresConfirmation, true)
    assert.equal(plan.native.id, current.id)
    verify(current)
    const result = await confirm('uninstall', plan, '--yes')
    assert(result.changed && !result.rebootRequired)
    verifyMachine(fixture)
    await status()
  }
  try {
    const pkg = (await run('info', ref)).detail.releases[0].packages[0]
    assert.equal(pkg.installer, installer)
    assert.equal(pkg.productKey, format === 'EXE' ? key : null)
    assert.deepEqual(pkg.supportedModes, ['download-only', 'unattended', 'interactive'])
    const plan = await run('install', ref, '--dry-run')
    assert.equal(plan.installer, installer)
    assert.equal(plan.requiresConfirmation, true)
    assert.match(plan.planSha256, /^[a-f0-9]{64}$/)
    assert.equal(plan.planSha256, (await run('install', ref, '--dry-run', '--expect-plan-sha256', plan.planSha256)).planSha256)
    const wizard = await run('install', ref, '--interactive', '--dry-run')
    assert.equal(wizard.installer, installer)
    assert.equal(wizard.interactive, true)
    assert.equal(wizard.changed, false)
    assert.notEqual(wizard.planSha256, plan.planSha256)
    await assert.rejects(run('install', ref, '--dry-run', '--expect-plan-sha256', wizard.planSha256), /STALE_PLAN/)
    current = pair[1]
    await assert.rejects(run('install', ref, '--dry-run', '--expect-plan-sha256', plan.planSha256), /STALE_PLAN/)
    current = pair[0]
    const download = await run('install', ref, '--download-only', '--dry-run')
    assert.equal(download.operation, 'download')
    assert.equal(download.changed, false)
    assert.equal(download.path, join(temp, `xthub-${name}-${current.version}-${current.index}.${format.toLowerCase()}`))
    await assert.rejects(run('install', ref, '--interactive', '--non-interactive'), /cannot be combined/)
    await assert.rejects(run('install', ref, '--non-interactive'), /requires --yes/)
    assert.equal(downloads, 0)
    if (preview) return
    verifyMachine(fixture)
    authorized = true
    const installed = await confirm('install', plan, '--yes')
    assert(installed.changed && !installed.rebootRequired)
    verify(current)
    await status('ok')
    assert.equal((await run('install', ref)).changed, false)
    current = pair[1]
    const update = await run('update', ref, '--check')
    assert.equal(update.updateAvailable, true)
    assert.equal(downloads, 1)
    verify(pair[0])
    authorized = true
    const updated = await confirm('update', update, '--yes')
    assert(updated.changed && !updated.rebootRequired)
    verify(current)
    assert.equal(downloads, 2)

    // Simulate losing the local commit after the installer succeeded.
    renameSync(directory(), join(directory(), '..', '.pending-' + name))
    await status('pending-recovery')
    const interrupted = await run('repair', ref, '--dry-run')
    assert.equal(interrupted.repairScope, 'interrupted-install')
    assert.equal((await confirm('repair', interrupted)).recovery, 'verified')
    await status('ok')
    const receipt = verify(current)
    await assert.rejects(run('uninstall', ref), /requires --yes/)
    await remove()

    // Replay the verified receipt in a second isolated home after removal.
    home = join(temp, 'recovery')
    mkdirSync(join(directory(), 'app'), { recursive: true })
    writeFileSync(join(directory(), 'app', 'installer.' + format.toLowerCase()), current.bytes, { flag: 'wx' })
    writeFileSync(join(directory(), 'receipt.json'), JSON.stringify(receipt), { flag: 'wx' })
    await status('missing')
    await assert.rejects(run('repair', ref), /requires --yes/)
    verifyMachine(fixture)
    const repair = await run('repair', ref, '--dry-run')
    assert.equal(repair.repairScope, 'native-reinstall')
    assert.equal(repair.requiresConfirmation, true)
    assert.equal(repair.packageId, current.index)
    assert.equal(repair.sha256, current.hash)
    assert.equal(repair.installer, installer)
    assert.equal((await confirm('repair', repair, '--yes')).recovery, 'restored')
    await status('ok')
    assert.equal(downloads, 2)
    await remove()
    console.log(installer + ' Windows lifecycle, detection and recovery passed')
  } finally {
    server.close()
    if (preview) {
      for (const path of [join(home, 'software', digest(site)), join(home, 'software'), home, temp]) {
        if (lstatSync(path, { throwIfNoEntry: false })) {
          plain(path, true)
          rmdirSync(path)
        }
      }
    }
  }
}

assert(process.platform === 'win32' && process.arch === 'x64', 'Requires Windows and x64 Node')
const args = process.argv.slice(2)
if (args.length === 1 && args[0] === '--self-test') {
  for (const installer of ['msi', 'inno', 'nsis']) {
    const fixture = fixtures('.', { fixtureId: randomUUID(), installer,
      productCodes: [1, 2].map(() => '{' + randomUUID().toUpperCase() + '}'),
      sha256: [1, 2].map(index => digest('simulation-' + index)) }, true)
    const empty = { products: [], related: [], registered: [] }
    verifyProducts(fixture, empty)
    const [first, second] = fixture.pair
    const installed = {
      registered: [{ name: fixture.name, id: first.id, version: first.version }],
      related: fixture.format === 'MSI' ? [first.id] : [],
      products: fixture.format === 'MSI' ? [{ id: first.id, version: first.version }] : []
    }
    verifyProducts(fixture, installed, first)
    assert.throws(() => verifyProducts(fixture, installed))
    assert.throws(() => verifyProducts(fixture, installed, second))
    assert.throws(() => verifyProducts(fixture, { ...installed, registered: [...installed.registered, {}] }, first))
    assert.throws(() => verifyProducts(fixture, { ...empty, related: ['existing'] }))
    await smoke(fixture, true)
  }
  console.log('Preview and collision checks passed. No native packages downloaded or installed.')
} else {
  assert(args.length === 2 && args[0] === '--disposable-vm' && uuid.test(process.env.ASTRONHUB_WINDOWS_SMOKE_VM),
    'Use --self-test for safe previews. Real installation requires an explicitly confirmed disposable VM.')
  const dir = realpathSync.native(resolve(args[1]))
  const manifest = JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8').replace(/^\uFEFF/, ''))
  assert.equal(manifest.fixtureId, process.env.ASTRONHUB_WINDOWS_SMOKE_VM, 'Confirm the fixture ID explicitly')
  assert.deepEqual(readWindows(vmCheck), { vm: true, admin: true, offline: true },
    'Use an elevated shell in an offline, disposable Windows VM')
  await smoke(fixtures(dir, manifest, false), false)
}
