import { spawn } from 'node:child_process'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'

export type Command = (file: string, args: string[], params?: Record<string, string>, showWindow?: boolean, timeoutMs?: number) => Promise<{
  code: number
  output: string
}>

// Installers get only OS settings, never the CLI's bearer tokens, npm secrets or
// project environment. All callers use literal programs and argument vectors.
export const runNative: Command = async (file, args, params = {}, showWindow = false, timeoutMs) => {
  const env: Record<string, string> = {
    ...params,
    PATH: process.platform === 'win32' ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '/usr/sbin:/usr/bin:/sbin:/bin',
    LC_ALL: 'C', DEBIAN_FRONTEND: 'noninteractive'
  }
  // nvm-windows finds the active Node through PATH. Expose only its configured link, not the caller's PATH.
  if (process.platform === 'win32' && params.NVM_SYMLINK) env.PATH += ';' + params.NVM_SYMLINK
  for (const name of [
    'HOME', 'USER', 'LOGNAME', 'TMP', 'TEMP', 'TMPDIR', 'SystemRoot', 'windir', 'USERPROFILE',
    'LOCALAPPDATA', 'APPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles',
    'SystemDrive', 'ComSpec', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USERDOMAIN', 'ALLUSERSPROFILE'
  ]) {
    const value = process.env[name]
    if (value) env[name] = value
  }
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: !showWindow, shell: false, env, stdio: ['ignore', 'pipe', 'ignore'],
      ...(timeoutMs ? { timeout: timeoutMs } : {}),
      cwd: process.platform === 'win32' ? process.env.SystemRoot : '/'
    })
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (output.length < 65536) output += chunk
    })
    child.once('error', () => reject(new CliError(`Cannot start ${file}`, EXIT.filesystem)))
    child.once('close', code => resolve({ code: code ?? -1, output: output.trim() }))
  })
}

export async function checked(command: Command, file: string, args: string[], params?: Record<string, string>) {
  const result = await command(file, args, params)
  if (result.code !== 0) throw new CliError(`Native command failed: ${file}`, EXIT.generic, { nativeExitCode: result.code })
  return result.output
}
