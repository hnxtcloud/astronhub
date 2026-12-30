import { mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { checked, runNative, type Command } from './native-command'
import { installNative, probeNative, sameProduct, type NativeOptions, type NativePackage } from './native-package'

export type Installer = 'archive' | 'portable' | 'dmg' | 'msi' | 'nsis' | 'inno' | 'deb' | 'rpm'
export type NativeRecord = { native: NativePackage; uninstallHash?: string | undefined }

function invalid(message: string): never {
  throw new CliError(message, EXIT.validation)
}

export function installerFor(format: string, options: NativeOptions, previous?: NativePackage, platform = process.platform): Installer {
  if (format !== 'EXE' && (options.installer || options.productKey)) invalid('EXE options cannot be applied to another format')
  if (['ZIP', 'TAR_GZ', 'TAR_XZ'].includes(format)) return 'archive'
  if (platform === 'darwin' && format === 'DMG') return 'dmg'
  if (platform === 'linux' && format === 'DEB') return 'deb'
  if (platform === 'linux' && format === 'RPM') return 'rpm'
  if (platform === 'win32' && format === 'MSI') return 'msi'
  if (platform === 'win32' && format === 'EXE') {
    const saved = previous?.format === 'EXE' ? previous : undefined
    const mode = options.installer ?? saved?.installer
    if (mode === 'portable' && !options.productKey) return mode
    if ((mode === 'nsis' || mode === 'inno') && (options.productKey || saved?.id)) return mode
    throw new CliError('Select --installer portable or --installer nsis|inno with --product-key <uninstall-key>', EXIT.usage)
  }
  return invalid(`Unsupported ${format} installer for ${platform}`)
}

export function isNative(mode: Installer) {
  return !['archive', 'portable', 'dmg'].includes(mode)
}

export async function nativeStatus(record: NativeRecord, command = runNative) {
  const state = await probeNative(record.native, command)
  if (!state) return 'missing'
  if (state.version !== record.native.version || state.uninstallHash !== record.uninstallHash) return 'modified'
  return 'ok'
}

// Refuse to take ownership of pre-existing packages, including a new product
// code of a major MSI upgrade that already exists on the machine.
export async function preflightNative(next: NativePackage, previous?: NativeRecord, command = runNative) {
  if (previous) {
    if (!sameProduct(previous.native, next)) invalid('Cannot change the installed product identity')
    if (await nativeStatus(previous, command) !== 'ok') invalid('Native installation changed outside xthub')
    if (previous.native.id === next.id) return
  }
  if (await probeNative(next, command)) invalid('This product is already installed outside xthub')
}

export async function verifyNative(next: NativePackage, previous?: NativePackage, command = runNative) {
  const state = await probeNative(next, command)
  if (!state || state.version !== next.version) invalid('Native installation could not be verified')
  if (previous && previous.id !== next.id && await probeNative(previous, command)) {
    invalid('Previous product is still installed')
  }
  return state.uninstallHash
}

export async function applyNative(next: NativePackage, file: string, previous?: NativePackage, command = runNative, interactive = false, elevateSha256?: string) {
  const rebootRequired = await installNative(next, file, command, interactive, elevateSha256)
  return { rebootRequired, uninstallHash: await verifyNative(next, previous, command) }
}

export async function installDmg(file: string, target: string, command: Command = runNative) {
  // Mount outside the staging tree. No recursive cleanup may descend into a
  // still-mounted volume, even when detach fails.
  const mount = join(dirname(dirname(file)), '.volume-' + randomUUID())
  await mkdir(target)
  await checked(command, '/usr/bin/hdiutil', ['attach', file, '-readonly', '-nobrowse', '-mountpoint', mount])
  try {
    const apps = (await readdir(mount, { withFileTypes: true })).filter(e => e.isDirectory() && e.name.endsWith('.app'))
    if (apps.length !== 1) invalid('A DMG must contain exactly one top-level application')
    const app = join(target, apps[0]!.name)
    await checked(command, '/usr/bin/ditto', [join(mount, apps[0]!.name), app])
    await checked(command, '/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
    await checked(command, '/usr/sbin/spctl', ['--assess', '--type', 'execute', app])
  } finally {
    await checked(command, '/usr/bin/hdiutil', ['detach', mount])
  }
}
