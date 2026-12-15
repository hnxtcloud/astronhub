import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile, readdir, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { configPath } from './config'
import { parseResource, type Resource } from './catalog'
import { nativeSchema, sameProduct, type NativePackage } from './native-package'
import { applyNative, nativeStatus, verifyNative } from './installer'
import { hashFile } from './software-archive'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const receiptSchema = z.object({
  coordinate: z.string(), site: z.string(), version: z.string().min(1), packageId: z.number().int().positive(),
  sha256: digest, fingerprint: digest, installedAt: z.string(), native: nativeSchema.optional(),
  uninstallHash: digest.optional(), installer: z.enum(['archive', 'portable', 'dmg', 'msi', 'nsis', 'inno', 'deb', 'rpm']).optional(),
  tool: z.object({ command: z.string(), bin: z.string() }).optional()
})
export type Receipt = z.infer<typeof receiptSchema>

export function softwareRoot(site: string) {
  return resolve(dirname(configPath()), 'software', createHash('sha256').update(site).digest('hex'))
}

export function locations(site: string, resource: Resource) {
  const base = softwareRoot(site)
  const directory = join(base, resource.slug)
  return {
    base, directory, backup: join(base, '.previous-' + resource.slug),
    pending: join(base, '.pending-' + resource.slug)
  }
}

function invalid(message: string): never {
  throw new CliError(message, EXIT.validation)
}

export async function hasDirectory(directory: string) {
  try {
    if (!(await lstat(directory)).isDirectory()) invalid('Invalid installation directory')
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function fingerprint(directory: string, bundle = false): Promise<string> {
  const hash = createHash('sha256')
  const root = await realpath(directory)
  let files = 0
  async function visit(path: string) {
    if (!(await lstat(path)).isDirectory()) invalid('Expected a managed directory')
    for (const name of (await readdir(path)).sort()) {
      const file = join(path, name)
      const entry = await lstat(file)
      hash.update(JSON.stringify(name))
      if (entry.isDirectory()) {
        hash.update('[')
        await visit(file)
        hash.update(']')
      } else if (entry.isFile()) {
        hash.update(await hashFile(file))
        files++
      } else if (bundle && entry.isSymbolicLink()) {
        const link = await readlink(file)
        const target = relative(root, await realpath(file))
        if (isAbsolute(link) || isAbsolute(target) || target.startsWith('..')) invalid('External application link')
        hash.update(JSON.stringify({ link }))
      } else invalid('Unexpected link or special file in installation')
    }
  }
  await visit(directory)
  if (!files) invalid('Empty software installation')
  return hash.digest('hex')
}

export function installerFile(directory: string, pkg: Pick<NativePackage, 'format'>) {
  return join(directory, 'app', 'installer.' + pkg.format.toLowerCase())
}

export async function saveReceipt(directory: string, receipt: Receipt) {
  const tmp = join(directory, '.receipt-' + randomUUID())
  await writeFile(tmp, JSON.stringify(receiptSchema.parse(receipt)), { flag: 'wx', mode: 0o600 })
  await rename(tmp, join(directory, 'receipt.json'))
}

export async function readReceipt(directory: string, site: string, resource: Resource) {
  if (!await hasDirectory(directory)) return undefined
  const file = join(directory, 'receipt.json')
  if (!(await lstat(file)).isFile()) invalid('Invalid installation receipt file')
  const result = receiptSchema.safeParse(JSON.parse(await readFile(file, 'utf8')))
  if (!result.success || result.data.site !== site || result.data.coordinate !== resource.coordinate) invalid('Invalid installation receipt')
  return result.data
}

export async function inspectFiles(directory: string, receipt: Receipt) {
  const path = join(directory, 'app')
  if ((await readdir(directory)).some(name => name !== 'receipt.json' && name !== 'app')) return 'modified'
  const actual = await fingerprint(path, receipt.installer === 'dmg')
  if (actual !== receipt.fingerprint) return 'modified'
  if (receipt.native && (await hashFile(installerFile(directory, receipt.native))).toString('hex') !== receipt.sha256) return 'modified'
  return 'ok'
}

export async function readInstallation(site: string, resource: Resource) {
  const { directory } = locations(site, resource)
  const receipt = await readReceipt(directory, site, resource)
  if (!receipt) return undefined
  let status: string = await inspectFiles(directory, receipt).catch(() => 'damaged')
  if (status === 'ok' && receipt.native) {
    status = await nativeStatus({ native: receipt.native, uninstallHash: receipt.uninstallHash }).catch(() => 'unverified')
  }
  return { ...receipt, path: receipt.native ? null : join(directory, 'app'), status }
}

export async function listSoftware(site: string) {
  const names: string[] = await readdir(softwareRoot(site)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const result = []
  const slugs = new Set(names.map(name => name.replace(/^\.(previous|pending)-/, '')).filter(n => !n.startsWith('.')))
  for (const name of slugs) {
    const resource = parseResource(`software:${name}`)
    if (resource.slug !== name) invalid('Invalid software directory')
    const item = await readInstallation(site, resource)
    if (names.includes('.pending-' + name) || names.includes('.previous-' + name)) {
      result.push({ coordinate: resource.coordinate, ...item, status: 'pending-recovery' })
    } else if (item) result.push(item)
  }
  return result
}

type Locations = ReturnType<typeof locations>

export async function activate(paths: Locations, stage: string, replacing: boolean, publish?: () => Promise<void>) {
  const { directory, backup } = paths
  if (replacing) await rename(directory, backup)
  try {
    await rename(stage, directory)
    if (publish) {
      try { await publish() } catch (error) {
        await rename(directory, stage)
        throw error
      }
    }
  } catch (error) {
    if (replacing) await rename(backup, directory)
    throw error
  }
  if (replacing) await rm(backup, { recursive: true })
}

// A pending directory is written before invoking a native installer. Recovery
// commits a verified product or restores a previous receipt. Reinstalling a
// missing previous product additionally requires fresh user and catalog approval.
export async function reconcileSoftware(site: string, resource: Resource, approveRestore: (receipt: Receipt) => Promise<void>) {
  const paths = locations(site, resource)
  const { pending, backup, directory } = paths
  const old = await readReceipt(backup, site, resource)
  if (old) {
    if (!await hasDirectory(directory)) await rename(backup, directory)
    else {
      const current = await readInstallation(site, resource)
      if (current?.status !== 'ok' || await inspectFiles(backup, old) !== 'ok') invalid('Inspect the interrupted replacement manually')
      await rm(backup, { recursive: true })
    }
  }
  const stage = await readReceipt(pending, site, resource)
  if (stage && (!stage.native || await inspectFiles(pending, stage) !== 'ok')) invalid('Invalid pending installation')
  const current = await readInstallation(site, resource)
  if (!stage && !current) invalid('Software is not installed from this registry')
  if (current && await inspectFiles(directory, current) !== 'ok') invalid('Managed files changed during installation')
  if (current?.native && current.status === 'missing' && (!stage ||
      (stage.native && sameProduct(current.native, stage.native) && await nativeStatus({ native: stage.native }) === 'missing'))) {
    await approveRestore(current)
    const restored = await applyNative(current.native, installerFile(directory, current.native))
    await saveReceipt(directory, { ...current, uninstallHash: restored.uninstallHash })
    if (stage) await rm(pending, { recursive: true })
    return restored.rebootRequired ? 'restored-reboot-required' : 'restored'
  }
  if (!stage) {
    if (current?.status !== 'ok') invalid('Installed identity cannot be verified')
    return old ? 'restored' : 'unchanged'
  }
  if (!stage.native || (current && (!current.native || !sameProduct(current.native, stage.native)))) invalid('Pending product identity changed')
  try {
    stage.uninstallHash = await verifyNative(stage.native, current?.native)
  } catch (error) {
    if (!current && await nativeStatus({ native: stage.native }) === 'missing') {
      await rm(pending, { recursive: true })
      return 'discarded'
    }
    if (current?.status !== 'ok') throw error
    // A product-code change may leave two installed products. Do not
    // discard the pending record when the second identity still exists.
    if (current.native?.id !== stage.native.id && await nativeStatus({ native: stage.native }) !== 'missing') throw error
    await rm(pending, { recursive: true })
    return 'restored'
  }
  await saveReceipt(pending, stage)
  await activate(paths, pending, Boolean(current))
  return 'verified'
}
