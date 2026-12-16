import { createHash, randomUUID } from 'node:crypto'
import { chmod, chown, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'

function invalid(message: string): never { throw new CliError(message, EXIT.validation) }

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export async function readOptional(path: string, encoding: BufferEncoding = 'utf8'): Promise<string | undefined> {
  try {
    if (!(await lstat(path)).isFile()) invalid('Refusing to edit a link or special file')
    return await readFile(path, encoding)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export async function writeAtomic(path: string, text: string, expected: string | undefined,
  { encoding = 'utf8', preservePermissions = false }: { encoding?: BufferEncoding; preservePermissions?: boolean } = {}) {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID()
  const original = preservePermissions && process.platform !== 'win32' ? await lstat(path) : undefined
  try {
    await writeFile(temp, text, { flag: 'wx', mode: 0o600, encoding })
    if (original) {
      const staged = await lstat(temp)
      if (staged.uid !== original.uid || staged.gid !== original.gid) await chown(temp, original.uid, original.gid)
      await chmod(temp, original.mode & 0o777)
    }
    if (await readOptional(path, encoding) !== expected) invalid('Configuration changed during operation')
    await rename(temp, path)
  } finally { await rm(temp, { force: true }) }
}
