import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmod, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { astronhubHarness } from '../helpers/astronhub'
import defaultProfile from '../../astronhub/hosts.txt' with { type: 'text' }

const { run, temporaryProject } = astronhubHarness()

function confirm(plan: { fileSha256: string; profileSha256: string }) {
  return ['--yes', '--expect-file-sha256', plan.fileSha256, '--expect-profile-sha256', plan.profileSha256]
}

test('previews, applies and removes the default profile while preserving existing hosts entries', async () => {
  const fixture = await temporaryProject()
  const path = join(fixture.root, 'hosts')
  const original = '\xef\xbb\xbf# commentaire caf\xe9\r\n127.0.0.1 localhost\r\n22.56.110.66 CLOUD.XT.COM. alias # manual\r\n'
  await writeFile(path, original, 'latin1')
  if (process.platform !== 'win32') await chmod(path, 0o640)
  const invoke = (...args: string[]) => run(['hosts', ...args, '--hosts-file', path, '--json'], fixture)
  const current = await invoke('list')
  expect(current.code).toBe(0)
  const items = JSON.parse(current.stdout).items
  expect(items).toHaveLength(15)
  for (const hostname of ['auth.xt.com', 'xthub.xt.com', 'ai.xt.com']) {
    expect(items).toContainEqual(expect.objectContaining({ hostname, addresses: ['22.56.110.66'] }))
  }
  expect(items).toContainEqual(expect.objectContaining({ hostname: 'chat.xt.com', addresses: ['22.56.110.82'] }))
  expect(items).toContainEqual(expect.objectContaining({ hostname: 'cloud.xt.com', external: ['22.56.110.66'], missing: [] }))

  const preview = await invoke('apply', '--dry-run')
  expect(preview.code).toBe(0)
  expect(JSON.parse(preview.stdout)).toMatchObject({
    origin: 'builtin', fallbackReason: 'HTTP_404', wouldChange: true, changed: false
  })
  expect((await invoke('apply')).code).toBe(5)
  expect(await readFile(path, 'latin1')).toBe(original)

  const applied = await invoke('apply', ...confirm(JSON.parse(preview.stdout)))
  expect(applied.code).toBe(0)
  expect(JSON.parse(applied.stdout)).toMatchObject({ changed: true })
  const content = await readFile(path, 'latin1')
  expect(content.startsWith(`${original}# BEGIN xthub hosts\r\n`)).toBe(true)
  expect(content).toContain('22.56.110.66 auth.xt.com\r\n')
  expect(content).not.toContain('22.56.110.66 cloud.xt.com\r\n')
  if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o640)
  const again = await invoke('apply', '--yes')
  expect(again.code).toBe(0)
  expect(JSON.parse(again.stdout)).toMatchObject({ wouldChange: false, changed: false })
  expect(await readFile(path, 'latin1')).toBe(content)

  const after = '# user entry after the managed block\r\n127.0.0.2 other.local\r\n'
  await writeFile(path, content + after, 'latin1')
  expect((await invoke('remove', '--dry-run')).code).toBe(0)
  expect(await readFile(path, 'latin1')).toBe(content + after)
  expect((await invoke('remove', '--yes')).code).toBe(0)
  expect(await readFile(path, 'latin1')).toBe(original + after)
}, 30_000)

test('imports a custom profile and stops on conflicting mappings or invalid input', async () => {
  const fixture = await temporaryProject()
  const path = join(fixture.root, 'hosts')
  const profile = join(fixture.root, 'team-hosts.txt')
  const original = '192.0.2.1 SERVICE.LOCAL. other.local\n'
  await writeFile(path, original)
  await writeFile(profile, '192.0.2.2 service.local\n')
  const invoke = (...args: string[]) => run(['hosts', ...args, '--hosts-file', path, '--json'], fixture)
  const conflict = await invoke('apply', profile, '--yes')
  expect(conflict.code).toBe(6)
  expect(JSON.parse(conflict.stderr).details.conflicts).toMatchObject([{ hostname: 'service.local', external: ['192.0.2.1'] }])
  expect(await readFile(path, 'utf8')).toBe(original)

  await writeFile(profile, '300.0.0.1 bad.local\n')
  expect((await invoke('apply', profile, '--dry-run')).code).toBe(6)
  await writeFile(profile, '192.0.2.1 service.local other.local\n2001:0db8::1 service.local # IPv6\n')
  const applied = await invoke('apply', profile, '--yes')
  expect(applied.code).toBe(0)
  expect(await readFile(path, 'utf8')).toBe(`${original}# BEGIN xthub hosts\n2001:db8::1 service.local\n# END xthub hosts\n`)

  const damaged = `${original}# BEGIN xthub hosts\n127.0.0.1 unrelated.local\n`
  await writeFile(path, damaged)
  expect((await invoke('remove', '--yes')).code).toBe(6)
  expect(await readFile(path, 'utf8')).toBe(damaged)
}, 30_000)

test('uses the latest managed hosts profile from the configured xthub site', async () => {
  const fixture = await temporaryProject()
  const path = join(fixture.root, 'hosts')
  await writeFile(path, '127.0.0.1 localhost\n')
  const userEdit = '127.0.0.1 localhost my-machine\n'
  let editDuringRequest = false
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== '/api/v1/cli/hosts') return new Response('not found', { status: 404 })
      if (editDuringRequest) await writeFile(path, userEdit)
      return Response.json({ code: 0, data: {
        version: '2026.12.21.1',
        content: '192.0.2.44 managed.example\n'
      } })
    }
  })
  try {
    const invoke = (...args: string[]) => run([
      'hosts', ...args, '--hosts-file', path, '--registry', `http://127.0.0.1:${server.port}`, '--json'
    ], fixture)
    const preview = await invoke('apply', '--dry-run')
    expect(preview.code).toBe(0)
    expect(JSON.parse(preview.stdout)).toMatchObject({
      origin: 'server', fallbackReason: null,
      items: [expect.objectContaining({ hostname: 'managed.example', addresses: ['192.0.2.44'] })],
      wouldChange: true
    })
    // Editors outside the CLI may ignore our advisory lock while we fetch the profile.
    editDuringRequest = true
    const concurrent = await invoke('apply', ...confirm(JSON.parse(preview.stdout)))
    expect(concurrent.code).toBe(6)
    expect(JSON.parse(concurrent.stderr)).toMatchObject({ code: 'LOCK_CONFLICT', changed: false })
    expect(await readFile(path, 'utf8')).toBe(userEdit)
  } finally {
    server.stop(true)
  }
}, 30_000)

test('binds identical mappings to their origin and refuses a silent fallback after confirmation', async () => {
  const fixture = await temporaryProject()
  const path = join(fixture.root, 'hosts')
  const profile = join(fixture.root, 'profile')
  const original = '127.0.0.1 localhost\n'
  await writeFile(path, original)
  await writeFile(profile, defaultProfile)
  let enabled = true
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: () => enabled ? Response.json({ code: 0, data: { content: defaultProfile } }) : new Response(null, { status: 503 })
  })
  try {
    const invoke = (...args: string[]) => run(['hosts', 'apply', ...args, '--registry', server.url.origin,
      '--hosts-file', path, '--json', '--quiet', '--non-interactive'], fixture)
    const remote = JSON.parse((await invoke('--dry-run')).stdout)
    expect(remote.origin).toBe('server')
    enabled = false
    const fallback = JSON.parse((await invoke('--dry-run')).stdout)
    const local = JSON.parse((await invoke(profile, '--dry-run')).stdout)
    expect(fallback).toMatchObject({ origin: 'builtin', fallbackReason: 'HTTP_503', items: remote.items })
    expect(local).toMatchObject({ origin: 'file', fallbackReason: null, items: remote.items })
    expect(new Set([remote.profileSha256, fallback.profileSha256, local.profileSha256]).size).toBe(3)
    const result = await invoke(...confirm(remote))
    expect(result.code).toBe(6)
    expect(JSON.parse(result.stderr).details).toMatchObject({ code: 'STALE_PLAN', changed: false })
    expect(await readFile(path, 'utf8')).toBe(original)
  } finally {
    server.stop(true)
  }
}, 30_000)

test('rechecks the file and selected profile for apply/remove without normalizing legacy bytes or a missing terminator', async () => {
  const fixture = await temporaryProject()
  const path = join(fixture.root, 'hosts')
  const profile = join(fixture.root, 'profile')
  const original = Buffer.from('\xef\xbb\xbf# caf\xe9\r\n127.0.0.1 localhost', 'latin1')
  const mapping = '192.0.2.1 test.local\n'
  await writeFile(path, original)
  await writeFile(profile, mapping)
  const invoke = (...args: string[]) => run(['hosts', ...args, '--hosts-file', path, '--json'], fixture)
  const preview = JSON.parse((await invoke('apply', profile, '--dry-run')).stdout)
  expect(preview).toMatchObject({
    writable: true, origin: 'file', fileSha256: createHash('sha256').update(original).digest('hex')
  })
  expect(preview.profileSha256).toMatch(/^[a-f0-9]{64}$/)
  await writeFile(profile, '192.0.2.2 test.local\n')
  const changedProfile = await invoke('apply', profile, ...confirm(preview))
  expect(changedProfile.code, changedProfile.stderr).toBe(6)
  expect(JSON.parse(changedProfile.stderr)).toMatchObject({ code: 'STALE_PLAN', changed: false })
  expect(await readFile(path)).toEqual(original)
  await writeFile(profile, mapping)
  expect((await invoke('apply', profile, ...confirm(preview))).code).toBe(0)
  const applied = await readFile(path)
  expect(applied.toString('latin1')).toContain('192.0.2.1 test.local')
  expect((await invoke('apply', profile, ...confirm(preview))).code).toBe(6)
  const removal = JSON.parse((await invoke('remove', '--dry-run')).stdout)
  expect(removal.origin).toBe('file')
  const edited = Buffer.concat([applied, Buffer.from(' # user edit')])
  await writeFile(path, edited)
  const stale = await invoke('remove', ...confirm(removal))
  expect(stale.code).toBe(6)
  expect(JSON.parse(stale.stderr).details).toMatchObject({ code: 'STALE_PLAN', changed: false })
  expect(await readFile(path)).toEqual(edited)
  await writeFile(path, applied)
  expect((await invoke('remove', ...confirm(removal))).code).toBe(0)
  expect(await readFile(path)).toEqual(original)
}, 45_000)

test('reports read-only hosts during preview and refuses replacement even when its parent directory is writable', async () => {
  const fixture = await temporaryProject()
  const path = join(fixture.root, 'hosts')
  const profile = join(fixture.root, 'profile')
  const original = '127.0.0.1 localhost'
  await writeFile(path, original)
  await writeFile(profile, '192.0.2.1 test.local\n')
  const invoke = (...args: string[]) => run(['hosts', 'apply', profile, ...args, '--hosts-file', path, '--json'], fixture)
  await chmod(path, 0o444)
  try {
    const preview = JSON.parse((await invoke('--dry-run')).stdout)
    expect(preview).toMatchObject({ writable: false, changed: false, wouldChange: true })
    expect((await invoke(...confirm(preview))).code).toBe(4)
    expect(await readFile(path, 'utf8')).toBe(original)
  } finally {
    await chmod(path, 0o600)
  }
}, 30_000)
