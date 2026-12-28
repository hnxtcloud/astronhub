// Run only in a disposable, offline container. See astronhub/README.md.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { promisify } from 'node:util'

assert(process.platform === 'linux' && existsSync('/.dockerenv') && process.env.ASTRONHUB_SMOKE === '1')
const rpm = process.argv[2] === 'rpm'
const format = rpm ? 'RPM' : 'DEB'
const root = '/tmp/astronhub-home'
const name = 'astronhub-native-fixture'
const path = '/usr/share/' + name + '/version'
const ref = 'software:fixture'
assert(!existsSync(path) && !existsSync(root))

function build(version) {
  const work = '/tmp/build-' + version
  if (rpm) {
    mkdirSync(work, { recursive: true })
    const spec = join(work, name + '.spec')
    writeFileSync(spec, `Name: ${name}
Version: ${version}
Release: 1
License: MIT
Summary: AstronHub fixture
BuildArch: noarch
%description
Test file
%install
mkdir -p %{buildroot}/usr/share/${name}
echo ${version} > %{buildroot}${path}
%files
${path}
`)
    execFileSync('rpmbuild', ['--define', '_topdir ' + work, '-bb', spec])
    return readFileSync(work + '/RPMS/noarch/' + name + '-' + version + '-1.noarch.rpm')
  }
  mkdirSync(work + '/DEBIAN', { recursive: true })
  mkdirSync(work + '/usr/share/' + name, { recursive: true })
  writeFileSync(work + path, version)
  writeFileSync(work + '/DEBIAN/control', `Package: ${name}
Version: ${version}
Architecture: all
Maintainer: Test <fixture@example.invalid>
Description: AstronHub fixture
`)
  execFileSync('dpkg-deb', ['--build', work, work + '.deb'])
  return readFileSync(work + '.deb')
}

let version = '1.0.0'
let bytes = build(version)
let downloads = 0
const server = createServer((req, res) => {
  assert.equal(req.headers.authorization, 'Bearer fixture')
  function send(data) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ code: 0, data }))
  }
  if (req.url === '/api/v1/software/apps/fixture') {
    return send({ slug: 'fixture', status: 'PUBLISHED', releases: [{ displayVersion: version, packages: [{
      id: Number(version[0]), status: 'PUBLISHED', format, targetOs: 'LINUX', targetArch: 'NOARCH',
      sha256: createHash('sha256').update(bytes).digest('hex'), byteSize: bytes.length
    }] }] })
  }
  if (req.method === 'POST' && req.url.endsWith('/download-sessions')) {
    downloads++
    return send({ sessionId: 'fixture' })
  }
  assert.equal(req.url, '/api/v1/software/downloads/fixture')
  res.end(bytes)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
async function run(...args) {
  const { stdout } = await promisify(execFile)(process.execPath, ['/cli.mjs', ...args, '--json', '--quiet'], {
    env: { ...process.env, ASTRONHUB_HOME: root, ASTRONHUB_TOKEN: 'fixture',
      ASTRONHUB_SKILL_REGISTRY: 'http://127.0.0.1:' + server.address().port }
  })
  return JSON.parse(stdout)
}

try {
  assert.equal((await run('install', ref, '--dry-run')).requiresConfirmation, true)
  await assert.rejects(run('install', ref, '--non-interactive'), /requires --yes/)
  assert.equal(downloads, 0)
  const installed = await run('install', ref, '--yes')
  assert.equal(installed.native.id, name)
  assert.equal(readFileSync(path, 'utf8').trim(), version)
  assert.equal((await run('list')).items[0].status, 'ok')
  assert.equal((await run('install', ref)).changed, false)
  version = '2.0.0'
  bytes = build(version)
  assert.equal((await run('update', ref, '--check')).updateAvailable, true)
  assert.equal(downloads, 1)
  await run('update', ref, '--yes')
  assert.equal(readFileSync(path, 'utf8').trim(), version)
  const base = join(root, 'software', readdirSync(join(root, 'software'))[0])
  renameSync(join(base, 'fixture'), join(base, '.pending-fixture'))
  assert.equal((await run('list')).items[0].status, 'pending-recovery')
  assert.equal((await run('repair', ref)).recovery, 'verified')
  if (rpm) execFileSync('rpm', ['-e', name])
  else execFileSync('dpkg', ['--remove', name])
  assert.equal((await run('list')).items[0].status, 'missing')
  await assert.rejects(run('repair', ref), /requires --yes/)
  const plan = await run('repair', ref, '--dry-run')
  assert.match(plan.planSha256, /^[a-f0-9]{64}$/)
  assert.equal((await run('repair', ref, '--yes', '--expect-plan-sha256', plan.planSha256)).recovery, 'restored')
  assert.equal(readFileSync(path, 'utf8').trim(), version)
  await assert.rejects(run('uninstall', ref), /requires --yes/)
  assert.equal((await run('uninstall', ref, '--dry-run')).changed, false)
  assert(existsSync(path))
  await run('uninstall', ref, '--yes')
  assert(!existsSync(path))
  assert.deepEqual((await run('list')).items, [])
  console.log(format + ' lifecycle and recovery passed')
} finally {
  server.close()
}
