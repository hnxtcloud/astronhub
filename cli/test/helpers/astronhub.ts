import { afterEach } from 'bun:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function astronhubHarness() {
  const entry = process.env.ASTRONHUB_TEST_ENTRY || fileURLToPath(new URL('../../src/astronhub.ts', import.meta.url))
  const runtime = process.env.ASTRONHUB_TEST_ENTRY ? 'node' : process.execPath
  const preloadUrl = new URL('./astronhub-default-site.mjs', import.meta.url)
  const preload = process.env.ASTRONHUB_TEST_ENTRY ? ['--import', preloadUrl.href] : ['--preload', fileURLToPath(preloadUrl)]
  const cleanup: Array<() => void | Promise<void>> = []
  afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

  async function temporaryProject() {
    const root = await mkdtemp(join(tmpdir(), 'astronhub-test-'))
    cleanup.push(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
    const cwd = join(root, 'project')
    const home = join(root, 'home')
    await mkdir(cwd)
    await mkdir(home)
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ name: 'fixture-app', version: '1.0.0', private: true }))
    return { root, cwd, home }
  }

  async function run(args: string[], fixture: Awaited<ReturnType<typeof temporaryProject>>, extra: Record<string, string> = {}) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(ASTRONHUB_|SKILLHUB_|npm_config_registry$)/i.test(key)))
    const child = Bun.spawn([runtime, ...preload, entry, ...args], {
      cwd: fixture.cwd,
      env: { ...env, CI: 'true', HOME: fixture.home, USERPROFILE: fixture.home, ASTRONHUB_HOME: join(fixture.home, '.astronhub'), ...extra },
      stdout: 'pipe', stderr: 'pipe'
    })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { stdout, stderr, code }
  }

  return { run, cleanup, temporaryProject, entry, runtime }
}
