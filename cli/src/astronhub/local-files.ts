import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'

function invalid(message: string): never { throw new CliError(message, EXIT.validation) }

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export async function readOptional(path: string): Promise<string | undefined> {
  try {
    if (!(await lstat(path)).isFile()) invalid('Refusing to edit a link or special file')
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export async function writeAtomic(path: string, text: string, expected: string | undefined) {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, text, { flag: 'wx', mode: 0o600 })
    if (await readOptional(path) !== expected) invalid('Configuration changed during operation')
    await rename(temp, path)
  } finally { await rm(temp, { force: true }) }
}
