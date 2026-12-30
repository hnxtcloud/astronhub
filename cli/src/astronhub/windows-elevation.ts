import { win32 } from 'node:path'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { runNative, type Command } from './native-command'

// PowerShell stays unelevated. ShellExecute requests consent only for the
// exact target executable. No CLI, shell script, arbitrary flags or registry
// credentials are passed to the privileged process.
const launch = String.raw`
$ErrorActionPreference = 'Stop'
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.UseShellExecute = $true
$start.Verb = 'runas'
$start.WindowStyle = 'Hidden'
$start.WorkingDirectory = [Environment]::SystemDirectory
if ($env:XTHUB_MSI) {
  $start.FileName = [IO.Path]::Combine([Environment]::SystemDirectory, 'msiexec.exe')
  $start.Arguments = '/i "' + $env:XTHUB_MSI + '" /qn /norestart'
  # Keep the verified package open without write/delete sharing across UAC.
  $stream = [IO.File]::OpenRead($env:XTHUB_MSI)
  $sha = [Security.Cryptography.SHA256]::Create()
  $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
  if ($digest -ne $env:XTHUB_MSI_SHA256) { [Console]::Write('hash-mismatch'); exit 13 }
} else {
  $start.FileName = [IO.Path]::Combine($env:NVM_HOME, 'nvm.exe')
  $start.Arguments = 'use ' + $env:XTHUB_NODE_VERSION
}
try {
  $child = [Diagnostics.Process]::Start($start)
} catch {
  $cause = $_.Exception.GetBaseException()
  if ($cause -is [ComponentModel.Win32Exception]) {
    [Console]::Write('start-failed')
    exit $cause.NativeErrorCode
  }
  throw
}
$child.WaitForExit()
exit $child.ExitCode`

function checkPath(path: string) {
  if (!/^[a-z]:[\\/]/i.test(path) || /["\p{Cc}]/u.test(path) || path.slice(2).includes(':')) {
    throw new CliError('Elevation requires a local Windows path', EXIT.validation)
  }
}

async function requestElevation(command: Command, params: Record<string, string>) {
  const shell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { code, output } = await command(shell, ['-NoProfile', '-NonInteractive', '-Command', launch], params)
  if (output === 'hash-mismatch') {
    throw new CliError('MSI changed before elevation', EXIT.validation, { code: 'MSI_INTEGRITY_FAILED', changed: false })
  }
  if (code === 1223) {
    throw new CliError('Windows elevation cancelled', EXIT.generic, {
      code: 'UAC_CANCELLED', cancelled: true, nativeExitCode: code, retryable: true
    })
  }
  if (output === 'start-failed') {
    throw new CliError('Windows could not start the elevated process', EXIT.generic, {
      code: 'ELEVATION_FAILED', nativeExitCode: code, retryable: true
    })
  }
  return code
}

export async function elevateMsi(file: string, sha256: string, command: Command = runNative) {
  checkPath(file)
  if (!/\.msi$/i.test(file) || !/^[0-9a-f]{64}$/i.test(sha256)) {
    throw new CliError('Expected a verified MSI package', EXIT.validation)
  }
  return requestElevation(command, { XTHUB_MSI: file, XTHUB_MSI_SHA256: sha256 })
}

export async function elevateNvm(home: string, symlink: string, version: string, command: Command = runNative) {
  checkPath(home)
  checkPath(symlink)
  if (!/^[1-9]\d{0,2}\.\d+\.\d+$/.test(version)) throw new CliError('Expected an exact Node.js version', EXIT.validation)
  const code = await requestElevation(command, { NVM_HOME: home, NVM_SYMLINK: symlink, XTHUB_NODE_VERSION: version })
  if (code !== 0) throw new CliError('Elevated nvm switch failed', EXIT.generic, { nativeExitCode: code })
}
