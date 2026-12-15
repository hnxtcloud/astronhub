import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, rename, rm } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { configPath } from './config'
import { hasDirectory, type Receipt } from './software-store'
import { ensureToolPath } from './tool-path'
import { invalid, validateBin } from './toolchain-store'

type Tool = NonNullable<Receipt['tool']>

export function toolCommand(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(value) ||
      /^(con|prn|aux|nul|com\d|lpt\d|xthub|xthub-cli|astronhub)$/.test(value)) {
    invalid('This application has no valid CLI command configured in xthub')
  }
  return value
}

function entry(command: string) {
  const bin = resolve(dirname(configPath()), 'bin')
  const name = toolCommand(command) + (process.platform === 'win32' ? '.exe' : '')
  return { bin, path: join(bin, name) }
}

async function stat(path: string) {
  try { return await lstat(path, { bigint: true }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
}

// A hard link exposes only the selected binary and preserves native argument
// handling on Windows. Compare file identities before replacing/removing it.
async function owned(path: string, directory: string, tool?: Tool) {
  const current = await stat(path)
  if (!current) return false
  const original = tool && await stat(join(directory, 'app', validateBin(tool.bin)))
  if (!current.isFile() || !original?.isFile() || current.dev !== original.dev || current.ino !== original.ino) {
    invalid('Refusing to replace an unrelated command: ' + path)
  }
  return true
}

export async function unlinkTool(directory: string, tool: Tool) {
  const { bin, path } = entry(tool.command)
  if (await hasDirectory(bin) && await owned(path, directory, tool)) await rm(path)
}

export async function exposeTool(directory: string, tool: Tool, previousDirectory: string, previous?: Tool) {
  const { bin, path } = entry(tool.command)
  if (!await hasDirectory(bin)) await mkdir(bin, { mode: 0o700 })
  const replacing = await owned(path, previousDirectory, previous)
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.com', '.ps1'] : ['']
  for (const folder of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const suffix of extensions) {
      const other = resolve(folder.replace(/^"|"$/g, ''), tool.command + suffix)
      if (process.platform === 'win32' ? other.toLowerCase() === path.toLowerCase() : other === path) continue
      const file = await stat(other)
      if (file && !file.isDirectory()) invalid('Another command already exists on PATH: ' + other)
    }
  }
  const executable = join(directory, 'app', validateBin(tool.bin))
  const same = replacing && directory === previousDirectory
  const temp = path + '.' + randomUUID()
  if (!same) await link(executable, replacing ? temp : path)
  try {
    const result = await ensureToolPath(bin)
    if (replacing && !same) await rename(temp, path)
    return { ...result, commandPath: path, changed: !same || result.pathChanged,
      message: result.restartShell ? `Open a new terminal to run ${tool.command}.` : `${tool.command} is on your PATH.` }
  } catch (error) {
    if (!same) await rm(replacing ? temp : path, { force: true })
    throw error
  }
}
