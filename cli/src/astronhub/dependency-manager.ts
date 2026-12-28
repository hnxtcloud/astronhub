import spawn from 'cross-spawn'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { parse } from 'yaml'
import { valid } from 'semver'
import { EXIT } from '../shared/constants'
import { fail } from './dependency-registry'
import { startRegistryProxy } from './registry-proxy'
import type { Selection, Snapshot } from './dependency-project'

type Manager = Selection['pm']

// Use a separate config and cache. Never inherit package-manager options, site
// credentials, Node preload hooks or raw process output in the JSON transport.
function execute(pm: Manager, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<string>((done, reject) => {
    const child = spawn(pm, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 180_000 })
    let text = ''
    child.stdout?.on('data', data => { if (text.length < 512) text += String(data) })
    const stop = () => child.kill()
    const cleanup = () => {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    child.once('error', error => { cleanup(); reject(error) })
    child.once('close', code => {
      cleanup()
      if (code === 0) done(text.trim())
      else reject(new Error('Package manager failed'))
    })
  })
}

export async function withManager<T>(pm: Manager, registry: string,
  action: (manager: { version: string; stage: string; install: (cwd: string, preview: boolean, deny: boolean) => Promise<void> }) => Promise<T>) {
  const temp = await mkdtemp(join(tmpdir(), 'xthub-dep-'))
  try {
    const stage = join(temp, 'project')
    await mkdir(stage)
    const env: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(process.env)) {
      if (/^(path|pathext|systemroot|comspec|windir|temp|tmp|lang|systemdrive|localappdata|appdata|programfiles)$/i.test(key)) env[key] = value
    }
    const config = join(temp, 'user.npmrc')
    const auth = process.env.ASTRONHUB_NPM_TOKEN
    if (auth && /[\r\n]/.test(auth)) fail('INVALID_SOURCE', EXIT.usage)
    const url = new URL(registry)
    const settings = auth ? '//' + url.host + url.pathname + ':_authToken=' + auth + '\n' : ''
    await writeFile(config, settings, { mode: 0o600, flag: 'wx' })
    Object.assign(env, { HOME: temp, USERPROFILE: temp, CI: 'true', COREPACK_ENABLE_NETWORK: '0',
      COREPACK_ENABLE_PROJECT_SPEC: '0', npm_config_userconfig: config, npm_config_cache: join(temp, 'cache'),
      npm_config_update_notifier: 'false', npm_config_registry: registry, npm_config_fetch_retries: '0',
      pnpm_config_registry: registry, pnpm_config_fetch_retries: '0', pnpm_config_manage_package_manager_versions: 'false',
      npm_config_manage_package_manager_versions: 'false', npm_config_package_manager_strict: 'false' })
    const version = await execute(pm, ['--version'], stage, env).catch(() => fail('UNSUPPORTED', EXIT.usage))
    if (!valid(version)) fail('UNSUPPORTED', EXIT.usage)
    return await action({
      version, stage,
      async install(cwd, preview, deny) {
        const args = pm === 'npm'
          ? ['install', preview ? '--package-lock-only' : '--no-save', '--no-audit', '--no-fund', '--include=dev']
          : ['install', preview ? '--lockfile-only' : '--frozen-lockfile', '--ignore-pnpmfile']
        if (preview || deny) args.push('--ignore-scripts')
        // xthub and some private repositories reject an encoded slash in scoped
        // metadata paths. The gateway retains stable upstream tarball URLs.
        const proxy = await startRegistryProxy(registry, auth)
        try {
          await execute(pm, args, cwd, { ...env, npm_config_registry: proxy.url, pnpm_config_registry: proxy.url })
            .catch(() => fail('MANAGER_FAILED', EXIT.generic))
        } finally { await proxy.close() }
      }
    })
  } finally { await rm(temp, { recursive: true, force: true, maxRetries: 3 }) }
}

export async function stageProject(stage: string, project: Snapshot) {
  for (const [path, contents] of project.files) {
    const target = join(stage, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, path === project.path ? project.after : contents)
  }
}

export function verifyLock(text: string, input: Selection, project: Snapshot, integrity: string | undefined, registry: string) {
  function checkUrl(value: string) {
    if (!URL.canParse(value)) fail('UNSUPPORTED', EXIT.validation)
    const url = new URL(value)
    if (!url.href.startsWith(registry) || url.search || url.hash || url.username || url.password) fail('UNSUPPORTED', EXIT.validation)
  }
  if (input.pm === 'npm') {
    const lock = JSON.parse(text) as { packages?: Record<string, {
      version?: string; integrity?: string; resolved?: string; link?: boolean
    }> }
    if (!lock.packages) fail('UNSUPPORTED', EXIT.validation)
    for (const entry of Object.values(lock.packages)) {
      if (entry.link && entry.resolved && project.workspaces.includes(entry.resolved)) continue
      if (entry.resolved) checkUrl(entry.resolved)
    }
    if (!integrity) return
    for (const dir of [input.workspace, '.']) {
      const entry = lock.packages[posix.join(dir, 'node_modules', input.name)]
      if (!entry) continue
      if (entry.version !== input.version || entry.integrity !== integrity) fail('INTEGRITY_MISMATCH', EXIT.validation)
      return
    }
  } else {
    const doc = parse(text) as { packages?: Record<string, { resolution?: { integrity?: string; tarball?: string } }>
      importers?: Record<string, Record<string, Record<string, { version?: string }>>> }
    const resolved = doc.importers?.[input.workspace]?.[project.field]?.[input.name]?.version
    const pkg = doc.packages?.[input.name + '@' + input.version]
    for (const item of Object.values(doc.packages ?? {})) {
      if (item.resolution?.tarball) checkUrl(item.resolution.tarball)
      if (item.resolution && ('repo' in item.resolution || 'directory' in item.resolution)) fail('UNSUPPORTED', EXIT.validation)
    }
    if (!integrity) return
    if (resolved?.split('(')[0] === input.version && pkg?.resolution?.integrity === integrity) return
  }
  fail('INTEGRITY_MISMATCH', EXIT.validation)
}

export async function verifyInstalled(project: Snapshot, input: Selection) {
  let dir = join(project.root, input.workspace)
  for (;;) {
    const file = resolve(dir, 'node_modules', input.name, 'package.json')
    const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (text) {
      const pkg = JSON.parse(text) as { name: string; version: string }
      if (pkg.name !== input.name || pkg.version !== input.version) fail('INTEGRITY_MISMATCH', EXIT.validation)
      return
    }
    if (dir === project.root) fail('NOT_FOUND', EXIT.validation)
    dir = dirname(dir)
  }
}
