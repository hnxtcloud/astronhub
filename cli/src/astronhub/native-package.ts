import { win32 } from 'node:path'
import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { checked, runNative, type Command } from './native-command'
import { elevateMsi } from './windows-elevation'
import { hashFile } from './software-archive'

export type NativeOptions = { installer?: string; productKey?: string; yes?: boolean }
const guid = z.string().regex(/^\{[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}$/i)
const packageName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9+._-]*$/)
const version = z.string().min(1).max(256).regex(/^[^\p{Cc}]+$/u)
const productKey = z.string().regex(/^[a-zA-Z0-9_{][a-zA-Z0-9_ +.{}()-]{0,200}$/)
const linux = { id: packageName, version, arch: packageName }
export const nativeSchema = z.discriminatedUnion('format', [
  z.object({ format: z.literal('DEB'), ...linux }),
  z.object({ format: z.literal('RPM'), ...linux }),
  z.object({ format: z.literal('MSI'), id: guid, version, family: guid.optional() }),
  z.object({ format: z.literal('EXE'), id: productKey, version, installer: z.enum(['nsis', 'inno']) })
])
export type NativePackage = z.infer<typeof nativeSchema>
export type NativeState = { version: string; uninstaller?: string; uninstallHash?: string }

export function validateNative(value: unknown): NativePackage {
  const result = nativeSchema.safeParse(value)
  if (!result.success) throw new CliError('Invalid native package identity', EXIT.validation)
  return result.data
}

function reject(message: string): never {
  throw new CliError(message, EXIT.validation)
}

const msiRead = `
$installer = New-Object -ComObject WindowsInstaller.Installer
$db = $installer.OpenDatabase($env:PACKAGE_FILE, 0)
$view = $db.OpenView('SELECT Property, Value FROM Property')
$view.Execute()
$properties = @{}
while ($row = $view.Fetch()) { $properties[$row.StringData(1)] = $row.StringData(2) }
$view.Close()
$result = @{format='MSI'; id=$properties.ProductCode; version=$properties.ProductVersion}
if ($properties.UpgradeCode) { $result.family = $properties.UpgradeCode }
$result | ConvertTo-Json -Compress`

const msiQuery = `
$installer = New-Object -ComObject WindowsInstaller.Installer
$state = $installer.ProductState($env:PRODUCT_ID)
if ($state -eq -1) { exit 0 }
if ($state -ne 5) { throw 'Inconsistent installation state' }
@{version=$installer.ProductInfo($env:PRODUCT_ID, 'VersionString')} | ConvertTo-Json -Compress`

// No command from the registry is evaluated. The adapter accepts only an
// absolute uninstaller path without arguments, and pins its hash on install.
const exeQuery = String.raw`
$found = @()
foreach ($root in 'HKCU:\Software','HKLM:\Software','HKLM:\Software\WOW6432Node') {
  $key = $root + '\Microsoft\Windows\CurrentVersion\Uninstall\' + $env:PRODUCT_ID
  if (Test-Path -LiteralPath $key) {
    $value = Get-ItemProperty -LiteralPath $key
    $found += @{version=$value.DisplayVersion; uninstaller=$value.UninstallString}
  }
}
if ($found.Count -gt 1) { throw 'Ambiguous uninstall key' }
if ($found.Count -eq 1) { $found[0] | ConvertTo-Json -Compress }`

function systemTool(file: string) {
  return win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', file)
}

async function windows(command: Command, script: string, params: Record<string, string>): Promise<unknown> {
  const result = await checked(command, systemTool('WindowsPowerShell\\v1.0\\powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " + script], params)
  if (!result) return undefined
  try { return JSON.parse(result) } catch { reject('Cannot read Windows package identity') }
}

const rpmQuery = '%{NAME}\\t%{EPOCHNUM}:%{VERSION}-%{RELEASE}\\t%{ARCH}'

export async function identifyNative(file: string, format: string, fullVersion: string, options: NativeOptions, command = runNative): Promise<NativePackage> {
  switch (format) {
    case 'MSI':
      return validateNative(await windows(command, msiRead, { PACKAGE_FILE: file }))
    case 'EXE':
      return validateNative({ format, id: options.productKey, version: fullVersion, installer: options.installer })
    case 'DEB': {
      const field = (name: string) => checked(command, '/usr/bin/dpkg-deb', ['--field', file, name])
      return validateNative({ format, id: await field('Package'), version: await field('Version'), arch: await field('Architecture') })
    }
    case 'RPM': {
      const [id, version, arch] = (await checked(command, '/usr/bin/rpm', ['-qp', '--queryformat', rpmQuery, file])).split('\t')
      return validateNative({ format, id, version, arch })
    }
    default: return reject('Unsupported native package format')
  }
}

export async function probeNative(pkg: NativePackage, command = runNative): Promise<NativeState | undefined> {
  if (pkg.format === 'MSI' || pkg.format === 'EXE') {
    const value = await windows(command, pkg.format === 'MSI' ? msiQuery : exeQuery, { PRODUCT_ID: pkg.id })
    if (value === undefined) return undefined
    const state = z.object({ version, uninstaller: z.string().optional() }).safeParse(value)
    if (!state.success) reject('Cannot verify installed Windows product')
    if (pkg.format === 'MSI') return { version: state.data.version }
    const uninstaller = (state.data.uninstaller ?? '').trim().replace(/^"([^"]+)"$/, '$1')
    if (!/^[a-z]:\\[^"<>|:*?]+\.exe$/i.test(uninstaller)) reject('Expected a local Windows uninstaller without arguments')
    return { version: state.data.version, uninstaller, uninstallHash: (await hashFile(uninstaller)).toString('hex') }
  }
  if (pkg.format === 'DEB') {
    const result = await command('/usr/bin/dpkg-query', ['-W', '-f=${db:Status-Status}\\t${Version}\\t${Architecture}', pkg.id])
    if (result.code === 1 && !result.output) return undefined
    const [state, installed, arch] = result.output.split('\t')
    if (result.code !== 0 || !installed || arch !== pkg.arch) reject('Cannot verify Debian package identity')
    if (state === 'config-files' || state === 'not-installed') return undefined
    if (state !== 'installed') reject('Incomplete Debian package state')
    return { version: installed }
  }
  const result = await command('/usr/bin/rpm', ['-q', '--queryformat', rpmQuery, pkg.id + '.' + pkg.arch])
  if (result.code === 1 && result.output === `package ${pkg.id}.${pkg.arch} is not installed`) return undefined
  const [name, installed, arch] = result.output.split('\t')
  if (result.code !== 0 || !installed || name !== pkg.id || arch !== pkg.arch) reject('Cannot verify RPM identity')
  return { version: installed }
}

export function sameProduct(old: NativePackage, next: NativePackage): boolean {
  if (old.format !== next.format) return false
  if (old.format === 'MSI' && next.format === 'MSI') {
    return old.id === next.id || Boolean(old.family && old.family === next.family)
  }
  if (old.format === 'EXE' && next.format === 'EXE') return old.id === next.id && old.installer === next.installer
  return old.id === next.id && 'arch' in old && 'arch' in next && old.arch === next.arch
}

export async function installNative(pkg: NativePackage, file: string, command = runNative, interactive = false, elevateSha256?: string) {
  switch (pkg.format) {
    case 'DEB': await checked(command, '/usr/bin/dpkg', ['--install', file]); break
    case 'RPM': await checked(command, '/usr/bin/rpm', ['-U', file]); break
    case 'MSI': return msiexec(command, '/i', file, interactive, elevateSha256)
    case 'EXE': {
      if (!interactive) {
        await checked(command, file, quietOptions(pkg.installer))
        break
      }
      const inno = pkg.installer === 'inno'
      const { code } = await command(file, inno ? ['/NORESTART'] : [], undefined, true)
      if (inno ? code === 2 || code === 5 : code === 1) throw cancelled(code)
      if (code !== 0) throw new CliError('Windows installation failed', EXIT.generic, { nativeExitCode: code })
      break
    }
  }
  return false
}

function quietOptions(installer: 'nsis' | 'inno') {
  return installer === 'nsis' ? ['/S'] : ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-']
}

function cancelled(code: number) {
  return new CliError('Installation cancelled', EXIT.generic, { cancelled: true, nativeExitCode: code })
}

async function msiexec(command: Command, action: '/i' | '/x', value: string, interactive = false, elevateSha256?: string) {
  const code = elevateSha256 !== undefined ? await elevateMsi(value, elevateSha256, command)
    : (await command(systemTool('msiexec.exe'), [action, value, interactive ? '/qf' : '/qn', '/norestart'], undefined, interactive)).code
  if (code === 1602) throw cancelled(code)
  if (code !== 0 && code !== 3010) throw new CliError('Windows Installer failed', EXIT.generic, { nativeExitCode: code })
  return code === 3010
}

export async function removeNative(pkg: NativePackage, uninstallHash?: string, command = runNative) {
  const state = await probeNative(pkg, command)
  if (!state) return false
  if (state.version !== pkg.version) reject('Installed version changed outside xthub')
  let reboot = false
  switch (pkg.format) {
    case 'MSI': reboot = await msiexec(command, '/x', pkg.id); break
    case 'DEB': await checked(command, '/usr/bin/dpkg', ['--remove', pkg.id]); break
    case 'RPM': await checked(command, '/usr/bin/rpm', ['-e', pkg.id + '.' + pkg.arch]); break
    case 'EXE':
      if (!state.uninstaller || !uninstallHash || uninstallHash !== state.uninstallHash) reject('Uninstaller identity changed')
      await checked(command, state.uninstaller, quietOptions(pkg.installer))
      break
  }
  if (await probeNative(pkg, command)) reject('Removal not verified, retaining local receipt')
  return reboot
}
