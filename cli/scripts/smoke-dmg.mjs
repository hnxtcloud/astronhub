// Run explicitly on a disposable Mac. See docs/35-dmg-acceptance.md.
// The fixture is never launched. Signing and notarization are separate release steps.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const name = 'AstronHubDmgFixture'
const app = name + '.app'
const versions = ['1.0.0', '2.0.0']
const marker = 'Contents/Resources/version.txt'
const ref = 'software:dmg-fixture'
const entry = fileURLToPath(new URL('../dist/astronhub-cli/bin/astronhub.mjs', import.meta.url))

/** @param {string} version */
function plist(version) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${name}</string>
  <key>CFBundleExecutable</key><string>${name}</string>
  <key>CFBundleIdentifier</key><string>org.astronhub.smoke.dmgfixture</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
</dict></plist>
`
}

function prepare() {
  const source = mkdtempSync(join(realpathSync(tmpdir()), 'astronhub-dmg-source-'))
  const main = join(source, 'fixture.c')
  writeFileSync(main, 'int main(void) { return 0; }\n', { flag: 'wx' })
  for (const version of versions) {
    const bundle = join(source, version, app)
    mkdirSync(join(bundle, 'Contents/MacOS'), { recursive: true })
    mkdirSync(join(bundle, 'Contents/Resources'))
    writeFileSync(join(bundle, 'Contents/Info.plist'), plist(version), { flag: 'wx' })
    writeFileSync(join(bundle, marker), version, { flag: 'wx' })
    execFileSync('/usr/bin/clang', [main, '-o', join(bundle, 'Contents/MacOS', name)])
  }
  console.log(source)
}

/** @param {string} bundle */
function assess(bundle) {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
  execFileSync('/usr/sbin/spctl', ['--assess', '--type', 'execute', bundle])
}

/** @param {string} root @param {string} source @param {string} version @param {boolean} [tamper] */
function image(root, source, version, tamper = false) {
  const input = join(source, version, app)
  assert.equal(realpathSync(input), input)
  assert.equal(readFileSync(join(input, 'Contents/Info.plist'), 'utf8'), plist(version))
  assert.equal(readFileSync(join(input, marker), 'utf8'), version)
  const folder = join(root, tamper ? 'invalid' : version)
  mkdirSync(folder)
  const copy = join(folder, app)
  execFileSync('/usr/bin/ditto', [input, copy])
  assess(copy)
  // Keep the DMG digest valid but damage a sealed resource on a disposable copy.
  const file = join(copy, marker)
  assert.equal(realpathSync(file), file)
  assert.equal(lstatSync(file).nlink, 1)
  if (tamper) writeFileSync(file, 'broken')
  const dmg = folder + '.dmg'
  execFileSync('/usr/bin/hdiutil', ['create', '-srcFolder', folder, '-o', dmg])
  const bytes = readFileSync(dmg)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return { version, id: Number(version[0]), bytes, sha256 }
}

/** @param {string} root @param {string} source */
async function lifecycle(root, source) {
  const first = image(root, source, '1.0.0')
  const second = image(root, source, '2.0.0')
  const damaged = image(root, source, '2.0.0', true)
  let release = first
  let downloads = 0
  const token = randomUUID()
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
    const { id, version, bytes, sha256 } = release
    /** @param {unknown} data */
    function send(data) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ code: 0, data }))
    }
    if (req.method === 'GET' && req.url === '/api/v1/software/apps/dmg-fixture') {
      return send({ slug: 'dmg-fixture', status: 'PUBLISHED', releases: [{ displayVersion: version, packages: [{
        id, status: 'PUBLISHED', format: 'DMG', targetOs: 'MACOS', targetArch: 'NOARCH', sha256, byteSize: bytes.length
      }] }] })
    }
    if (req.method === 'POST' && req.url === '/api/v1/software/packages/' + id + '/download-sessions') {
      return send({ sessionId: 'fixture' })
    }
    if (req.method === 'GET' && req.url === '/api/v1/software/downloads/fixture') {
      downloads++
      return res.end(bytes)
    }
    return res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert(address && typeof address === 'object')
    const site = 'http://127.0.0.1:' + address.port
    const home = join(root, 'home')
    mkdirSync(home)
    const store = join(home, '.astronhub')
    const base = join(store, 'software', createHash('sha256').update(site).digest('hex'))
    const directory = join(base, 'dmg-fixture')
    const previous = join(base, '.previous-dmg-fixture')
    const bundle = join(directory, 'app', app)
    const file = join(bundle, marker)
    /** @param {string[]} args */
    const run = async (...args) => {
      const { stdout } = await promisify(execFile)(process.execPath, [entry, ...args, '--json'], {
        cwd: home, env: { HOME: home, TMPDIR: root, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C',
          ASTRONHUB_HOME: store, ASTRONHUB_TOKEN: token, ASTRONHUB_SKILL_REGISTRY: site }
      })
      return JSON.parse(stdout)
    }
    /** @param {ReturnType<typeof image>} expected */
    const verify = async expected => {
      const { items } = await run('list')
      assert.equal(items.length, 1)
      assert.equal(items[0].coordinate, ref)
      assert.equal(items[0].installer, 'dmg')
      assert.equal(items[0].status, 'ok')
      assert.equal(items[0].version, expected.version)
      assert.equal(items[0].sha256, expected.sha256)
      assert.equal(items[0].path, join(directory, 'app'))
      assert.equal(realpathSync(file), file)
      assert.equal(lstatSync(file).nlink, 1)
      assert.equal(readFileSync(file, 'utf8'), expected.version)
      assert.deepEqual(readdirSync(base), ['dmg-fixture'])
      assess(bundle)
    }

    const plan = await run('install', ref, '--dry-run')
    assert.equal(plan.installer, 'dmg')
    assert.equal(plan.requiresConfirmation, false)
    assert.equal(plan.path, join(directory, 'app'))
    assert.equal(downloads, 0)
    assert(!existsSync(directory))
    assert.equal((await run('install', ref)).changed, true)
    await verify(first)
    assert.equal((await run('install', ref)).changed, false)
    release = damaged
    assert.equal((await run('update', ref, '--check')).updateAvailable, true)
    assert.equal(downloads, 1)
    await assert.rejects(run('update', ref), { code: 1, message: /Native command failed: .*codesign/ })
    assert.equal(downloads, 2)
    await verify(first)

    // Reproduce both crash windows in activate(), using only the test receipt and files.
    release = second
    renameSync(directory, previous)
    assert.equal((await run('list')).items[0].status, 'pending-recovery')
    await assert.rejects(run('update', ref), { code: 4, message: /interrupted operation/ })
    assert.equal((await run('repair', ref, '--dry-run')).recovery, 'pending')
    assert.equal((await run('repair', ref)).recovery, 'restored')
    await verify(first)
    const saved = join(root, 'saved-v1')
    execFileSync('/usr/bin/ditto', [directory, saved])
    assert.equal((await run('update', ref)).changed, true)
    await verify(second)
    renameSync(saved, previous)
    assert.equal((await run('list')).items[0].status, 'pending-recovery')
    assert.equal((await run('repair', ref)).recovery, 'restored')
    await verify(second)

    writeFileSync(file, 'local change')
    assert.equal((await run('list')).items[0].status, 'modified')
    for (const operation of ['update', 'uninstall']) {
      await assert.rejects(run(operation, ref), { code: 6, message: /Local installation changed/ })
      assert.equal(readFileSync(file, 'utf8'), 'local change')
    }
    writeFileSync(file, second.version)
    await verify(second)
    assert.equal((await run('uninstall', ref, '--dry-run')).changed, false)
    assert(existsSync(file))
    assert.equal((await run('uninstall', ref)).changed, true)
    assert.deepEqual((await run('list')).items, [])
    assert.deepEqual(readdirSync(base), [])
    assert.equal(downloads, 3)
  } finally { server.close() }
}

if (process.platform !== 'darwin' || process.env.ASTRONHUB_SMOKE !== '1') {
  console.log('SKIP DMG smoke requires macOS and ASTRONHUB_SMOKE=1')
} else {
  assert.notEqual(process.getuid?.(), 0, 'Use an unprivileged disposable macOS account')
  if (process.argv.length === 3 && process.argv[2] === '--prepare') prepare()
  else {
    const input = process.argv[3]
    assert(process.argv.length === 4 && process.argv[2] === '--run' && input, 'Expected --prepare or --run <fixture-directory>')
    assert(lstatSync(entry).isFile(), 'Build the AstronHub CLI before testing')
    const temp = realpathSync(tmpdir())
    const source = realpathSync(input)
    assert.equal(dirname(source), temp)
    assert(/^astronhub-dmg-source-[A-Za-z0-9]{6}$/.test(basename(source)))
    const root = mkdtempSync(join(temp, 'astronhub-dmg-test-'))
    console.error('DMG test directory', root)
    await lifecycle(root, source)
    // Never walk into a remaining mount after failure. Only the successful
    // path with an empty software root reaches this cleanup.
    assert.equal(realpathSync(root), root)
    assert.equal(dirname(root), temp)
    rmSync(root, { recursive: true })
    console.log('DMG lifecycle and recovery passed')
  }
}
