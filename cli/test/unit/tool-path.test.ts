import { afterEach, expect, test } from 'bun:test'
import { link, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Command } from '../../src/astronhub/native-command'
import { ensureToolPath } from '../../src/astronhub/tool-path'

const scratch: string[] = []
async function home() {
  const dir = await mkdtemp(join(tmpdir(), 'xthub-path-'))
  scratch.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of scratch.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
})

test('does not change configuration when the current shell already has the tool directory', async () => {
  const noop = { pathChanged: false, restartShell: false }
  const dir = await home()
  expect(await ensureToolPath('/tools/bin', 'linux', { PATH: '/usr/bin:/tools/bin/', HOME: dir })).toEqual(noop)
  expect(await readdir(dir)).toEqual([])
  let invoked = false
  const run: Command = async () => { invoked = true; return { code: 0, output: 'changed' } }
  expect(await ensureToolPath('C:\\Tools\\bin', 'win32', { PATH: 'C:\\Other;"c:\\tools\\BIN\\"' }, run)).toEqual(noop)
  expect(invoked).toBe(false)
})

test('passes Windows paths as data and distinguishes a stale shell from a changed user PATH', async () => {
  const bin = "C:\\用户\\O'Hara & Tools\\bin"
  let calls = 0
  const run: Command = async (file, args, params) => {
    expect(file.endsWith('\\powershell.exe')).toBe(true)
    expect(args.join(' ')).not.toContain(bin)
    expect(args.at(-1)).toContain('DoNotExpandEnvironmentNames')
    expect(params).toEqual({ XTHUB_BIN: bin })
    return { code: 0, output: calls++ === 0 ? 'changed' : 'unchanged' }
  }
  expect(await ensureToolPath(bin, 'win32', {}, run)).toEqual({ pathChanged: true, restartShell: true })
  expect(await ensureToolPath(bin, 'win32', {}, run)).toEqual({ pathChanged: false, restartShell: true })
  await expect(ensureToolPath(bin, 'win32', {}, async () => ({ code: 1, output: '' }))).rejects.toThrow('user PATH')
})

test('appends once to interactive Bash and the existing login profile, preserving user text', async () => {
  const dir = await home()
  const env = { HOME: dir, SHELL: '/bin/bash' }
  const bin = "/tmp/O'Hara $(echo test) * [abc]/bin"
  const file = join(dir, '.bash_login')
  await writeFile(file, 'export MYVAR=1')
  expect(await ensureToolPath(bin, 'linux', env)).toEqual({ pathChanged: true, restartShell: true })
  expect(await ensureToolPath(bin, 'linux', env)).toEqual({ pathChanged: false, restartShell: true })
  expect((await readdir(dir)).sort()).toEqual(['.bash_login', '.bashrc'])
  const snippet = await readFile(join(dir, '.bashrc'), 'utf8')
  expect(await readFile(file, 'utf8')).toEqual('export MYVAR=1' + snippet)
  expect(snippet.match(/# xthub tools/g)).toHaveLength(1)
  expect(snippet).toContain("'/tmp/O'\\''Hara $(echo test) * [abc]/bin'")
  if (process.platform !== 'win32') {
    const child = Bun.spawn(['/bin/sh', '-c', 'PATH=/usr/bin; . "$1"; . "$1"; printf %s "$PATH"', 'sh', file])
    expect(await new Response(child.stdout).text()).toEqual('/usr/bin:' + bin)
    expect(await child.exited).toBe(0)
  }
})

test('respects ZDOTDIR, XDG_CONFIG_HOME and POSIX shell startup files', async () => {
  const dir = await home()
  const bin = "/tmp/x'thub\\bin"
  await ensureToolPath(bin, 'darwin', { HOME: dir, SHELL: '/bin/zsh', ZDOTDIR: join(dir, 'z') })
  await ensureToolPath(bin, 'linux', { HOME: dir, SHELL: '/bin/sh' })
  await ensureToolPath(bin, 'linux', { HOME: dir, SHELL: '/usr/bin/fish', XDG_CONFIG_HOME: join(dir, 'cfg') })
  expect(await readFile(join(dir, 'z', '.zshrc'), 'utf8')).toEqual(await readFile(join(dir, '.profile'), 'utf8'))
  const fish = await readFile(join(dir, 'cfg', 'fish', 'conf.d', 'xthub.fish'), 'utf8')
  expect(fish).toContain("contains -- '/tmp/x\\'thub\\\\bin' $PATH; or set -gx PATH")
})

test('rejects unsafe paths and leaves linked profiles untouched', async () => {
  const dir = await home()
  const env = { HOME: dir, SHELL: '/bin/sh' }
  const original = join(dir, 'other')
  await writeFile(original, 'untouched')
  await link(original, join(dir, '.profile'))
  await expect(ensureToolPath('/bin/xthub', 'linux', env)).rejects.toThrow('user PATH')
  expect(await readFile(original, 'utf8')).toBe('untouched')
  for (const path of ['./relative', '/bin:/etc', '/bin\nfalse']) {
    await expect(ensureToolPath(path, 'linux', env)).rejects.toThrow('Invalid tool directory')
  }
  await expect(ensureToolPath('C:\\bin;C:\\temp', 'win32', {}, async () => ({ code: 0, output: 'changed' })))
    .rejects.toThrow('Invalid tool directory')
})
