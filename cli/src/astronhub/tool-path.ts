import { constants } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, posix, win32 } from 'node:path'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { readOptional } from './local-files'
import { checked, runNative, type Command } from './native-command'

// Keep the original registry type and unexpanded text (e.g. %USERPROFILE%).
// Never persist the merged process PATH, which also contains machine entries.
const windowsPath = String.raw`
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
try {
  $path = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $kind = if ($null -eq $path) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $key.GetValueKind('Path') }
  if ($kind -notin 'String','ExpandString') { throw 'Invalid Path type' }
  $dir = $env:XTHUB_BIN
  foreach ($entry in ([string]$path -split ';')) {
    $value = $entry.Trim('"')
    if ($kind -eq 'ExpandString') { $value = [Environment]::ExpandEnvironmentVariables($value) }
    if ($value.TrimEnd('\') -eq $dir.TrimEnd('\')) { 'unchanged'; return }
  }
  if ($path -and !$path.EndsWith(';')) { $path += ';' }
  $next = [string]$path + $dir
  if ($next.Length -ge 32767) { throw 'Path too long' }
  $key.SetValue('Path', $next, $kind)
} finally { $key.Dispose() }
# Let Explorer refresh the environment for new terminals.
try {
  Add-Type -Name Notify -Namespace Xthub -MemberDefinition '
    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    public static extern System.IntPtr SendMessageTimeout(System.IntPtr hwnd, uint msg, System.IntPtr wp, string lp, uint flags, uint timeout, out System.IntPtr result);'
  $result = [IntPtr]::Zero
  [void][Xthub.Notify]::SendMessageTimeout([IntPtr]65535, 26, [IntPtr]::Zero, 'Environment', 2, 1000, [ref]$result)
} catch {}
'changed'`

async function appendProfile(file: string, line: string) {
  if (!isAbsolute(file)) throw new Error('Expected an absolute shell profile path')
  const previous = await readOptional(file)
  if (previous?.split(/\r?\n/).includes(line)) return false
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const flags = previous === undefined ? 'ax' : constants.O_NOFOLLOW
    ? constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW : 'a'
  const handle = await open(file, flags, 0o600)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid())) {
      throw new Error('Refusing to edit an unsafe shell profile')
    }
    await handle.writeFile('\n# xthub tools\n' + line + '\n')
    return true
  } finally { await handle.close() }
}

async function unixPath(binDir: string, env: NodeJS.ProcessEnv) {
  const home = env.HOME || homedir()
  const shell = posix.basename(env.SHELL || 'sh')
  if (shell === 'fish') {
    const dir = "'" + binDir.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'"
    const file = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'fish', 'conf.d', 'xthub.fish')
    return appendProfile(file, `contains -- ${dir} $PATH; or set -gx PATH $PATH ${dir}`)
  }
  const dir = "'" + binDir.replaceAll("'", "'\\''") + "'"
  const line = `case ":$PATH:" in *:${dir}:*) ;; *) export PATH="\${PATH:+$PATH:}"${dir} ;; esac`
  if (shell === 'zsh') return appendProfile(join(env.ZDOTDIR || home, '.zshrc'), line)
  if (shell === 'sh' || shell === 'dash') return appendProfile(join(home, '.profile'), line)
  if (shell !== 'bash') throw new Error('Unsupported shell')
  // Interactive and login Bash read different files. Do not create a
  // higher-priority login file that would suppress an existing profile.
  let login = join(home, '.profile')
  for (const name of ['.bash_profile', '.bash_login']) {
    const file = join(home, name)
    if (await readOptional(file) !== undefined) { login = file; break }
  }
  const changed = await appendProfile(join(home, '.bashrc'), line)
  return await appendProfile(login, line) || changed
}

export async function ensureToolPath(binDir: string, platform = process.platform, env = process.env,
  command: Command = runNative): Promise<{ pathChanged: boolean; restartShell: boolean }> {
  const windows = platform === 'win32'
  const paths = windows ? win32 : posix
  if (!paths.isAbsolute(binDir) || binDir.includes(paths.delimiter) || /\p{Cc}/u.test(binDir) ||
      (windows && /["%]/.test(binDir))) {
    throw new CliError('Invalid tool directory for PATH', EXIT.validation)
  }
  const normalize = (dir: string) => windows ? win32.normalize(dir.replace(/^"|"$/g, '')).replace(/\\$/, '').toLowerCase()
    : posix.normalize(dir).replace(/\/$/, '')
  if (env.PATH?.split(paths.delimiter).some(dir => normalize(dir) === normalize(binDir))) {
    return { pathChanged: false, restartShell: false }
  }
  try {
    if (!windows) return { pathChanged: await unixPath(binDir, env), restartShell: true }
    const powershell = win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const output = await checked(command, powershell,
      ['-NoProfile', '-NonInteractive', '-Command', windowsPath], { XTHUB_BIN: binDir })
    if (output === 'changed' || output === 'unchanged') return { pathChanged: output === 'changed', restartShell: true }
  } catch { /* Report a manual fallback without exposing the user's PATH. */ }
  throw new CliError(`Cannot update your shell configuration. Add ${binDir} to your user PATH.`, EXIT.filesystem, { binDir })
}
