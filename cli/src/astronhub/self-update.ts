import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sync as spawnSync } from 'cross-spawn'
import { lock } from 'proper-lockfile'
import { name as packageName } from '../../astronhub/package.json'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { packageEnvironment } from './package-process'
import { hashFile, unpackSoftware } from './software-archive'
import { latestCliRelease } from './version-check'

export interface SelfUpdateOptions {
  registry?: string
  check?: boolean
  dryRun?: boolean
  json?: boolean
}

const entry = 'bin/xthub.mjs'

async function checkPackage(directory: string, version: string) {
  const invalid = new CliError('Unexpected CLI package identity, version or command entry', EXIT.validation)
  try {
    const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
    if (pkg.name !== packageName || pkg.version !== version || !pkg.bin ||
        ![packageName, 'xthub', 'astronhub'].every(key => [entry, './' + entry].includes(pkg.bin[key])) ||
        Object.keys(pkg.bin).length !== 3 ||
        [pkg.dependencies, pkg.optionalDependencies, pkg.peerDependencies].some(deps => deps && Object.keys(deps).length)) {
      throw invalid
    }
    return await hashFile(join(directory, entry))
  } catch { throw invalid }
}

async function installVerified(bytes: Buffer, current: string, latest: string) {
  const temp = await mkdtemp(join(tmpdir(), 'xthub-self-update-'))
  try {
    const file = join(temp, `${packageName}-${latest}.tgz`)
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
    const staging = join(temp, 'staging')
    await unpackSoftware(file, staging, 'TAR_GZ', 64 * 1024 * 1024)
    const expected = await checkPackage(join(staging, 'package'), latest)

    // Resolve the active global prefix outside the user's project. An npx,
    // development or unrelated installation must never replace another CLI.
    const { env } = await packageEnvironment()
    const opts = { cwd: temp, env, encoding: 'utf8', windowsHide: true, timeout: 120000 } as const
    const root = spawnSync('npm', ['root', '--global'], opts)
    if (root.status !== 0 || !isAbsolute(root.stdout.trim())) {
      throw new CliError('Cannot determine the global npm directory. Check npm on PATH', EXIT.filesystem)
    }
    const installed = join(root.stdout.trim(), packageName)
    const running = await realpath(fileURLToPath(import.meta.url))
    if (await realpath(join(installed, entry)).catch(() => undefined) !== running) {
      throw new CliError('Run self-update from the xthub-cli installed globally by this npm', EXIT.usage)
    }
    const unlock = await lock(installed, { realpath: false, stale: 180000 })
    try {
      await checkPackage(installed, current)
      const result = spawnSync('npm', ['install', '--global', '--offline', '--ignore-scripts',
        '--no-audit', '--no-fund', '--no-update-notifier', file], opts)
      if (result.status !== 0) {
        throw new CliError('npm could not update xthub-cli. Check global install permissions and npm logs',
          EXIT.filesystem, { packageManagerExitCode: result.status })
      }
      if (!expected.equals(await checkPackage(installed, latest))) {
        throw new CliError('Installed CLI does not match the verified download', EXIT.validation)
      }
    } finally { await unlock() }
  } finally { await rm(temp, { recursive: true, force: true, maxRetries: 3 }) }
}

export async function selfUpdate(current: string, options: SelfUpdateOptions) {
  if (options.registry !== undefined && (typeof options.registry !== 'string' || !options.registry.trim())) {
    throw new CliError('Specify a single xthub URL with --registry', EXIT.usage)
  }
  const release = await latestCliRelease(current, options.registry)
  const preview = Boolean(options.check || options.dryRun)
  const result = { ok: true, currentVersion: current, latestVersion: release.version, registry: release.base,
    updateAvailable: release.updateAvailable, changed: false }
  if (!release.updateAvailable || preview) {
    if (options.json) return result
    return release.updateAvailable
      ? `xthub-cli ${current} → ${release.version}. Run xthub self-update${options.registry ? ' with the same --registry' : ''} to install.`
      : `xthub-cli ${current} is up to date.`
  }
  const { bytes, integrity } = await release.download()
  const algorithm = integrity.startsWith('sha512-') ? 'sha512' : 'sha256'
  if (integrity !== algorithm + '-' + createHash(algorithm).update(bytes).digest('base64')) {
    throw new CliError('CLI package integrity check failed', EXIT.validation)
  }
  await installVerified(bytes, current, release.version)
  return options.json ? { ...result, changed: true, installedVersion: release.version, updateAvailable: false }
    : `Updated xthub-cli ${current} → ${release.version}.`
}
