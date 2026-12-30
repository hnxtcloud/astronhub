import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import { extract } from 'tar-stream'
import { openPromise } from 'yauzl'
import { XzReadableStream } from 'xz-decompress'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'

export async function hashFile(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest()
}

export async function savePackage(response: Response, file: string, expected: { byteSize?: number; sha256: string }) {
  const invalid = () => new CliError('Software package integrity check failed', EXIT.validation,
    { code: 'INTEGRITY_MISMATCH', changed: false, retryable: false, files: [] })
  if (!response.body || response.status !== 200) throw invalid()
  const body = response.body
  const hash = createHash('sha256')
  let received = 0
  async function* chunks() {
    const reader = body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > (expected.byteSize ?? 16 * 1024 ** 3)) throw invalid()
        hash.update(value)
        yield value
      }
    } finally { await reader.cancel() }
  }
  await pipeline(chunks(), createWriteStream(file, { flags: 'wx', mode: 0o600 }))
  if ((expected.byteSize !== undefined && received !== expected.byteSize) || hash.digest('hex') !== expected.sha256) throw invalid()
}

// Only regular files and directories in a fresh staging directory. Apply the
// same portable path rules to both formats, including Windows device names.
function archiveValidator(budget: { remaining: number }) {
  const seen = new Set<string>()
  return (path: string, size: number) => {
    const name = path.replace(/^(\.\/)+/, '').replace(/\/$/, '')
    budget.remaining -= size
    const parts = name.split('/')
    if (parts.some(p => !p || p === '.' || p === '..' || /[\\:]|[. ]$/.test(p) || /\p{Cc}/u.test(p) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p)) ||
        seen.has(name.toLowerCase()) || !Number.isSafeInteger(size) || size < 0 ||
        budget.remaining < 0 || seen.size >= 200_000) {
      throw new CliError('Unsafe, duplicate or oversized software archive entry', EXIT.validation)
    }
    seen.add(name.toLowerCase())
    return name
  }
}

export async function unpackSoftware(file: string, target: string, format: string,
  maxBytes: number | { remaining: number } = 16 * 1024 ** 3) {
  const validate = archiveValidator(typeof maxBytes === 'number' ? { remaining: maxBytes } : maxBytes)
  await mkdir(target)
  if (format === 'TAR_GZ' || format === 'TAR_XZ' || format === 'TAR') {
    const archive = extract()
    const unpackEntries = async () => {
      for await (const entry of archive) {
        const { name, type, mode, size } = entry.header
        if (type === 'directory' && !size) {
          if (name !== './' && name !== '.') await mkdir(join(target, validate(name, 0)), { recursive: true })
          entry.resume()
          continue
        }
        if (type !== 'file') throw new CliError('Unsupported tar entry', EXIT.validation)
        const path = join(target, validate(name, size ?? 0))
        await mkdir(dirname(path), { recursive: true })
        await pipeline(entry, createWriteStream(path, { flags: 'wx', mode: (mode ?? 0) & 0o111 ? 0o755 : 0o644 }))
      }
    }
    const source = createReadStream(file)
    const input = format === 'TAR' ? pipeline(source, archive)
      : format === 'TAR_GZ' ? pipeline(source, createGunzip(), archive)
      : pipeline(new XzReadableStream(Readable.toWeb(source) as unknown as ReadableStream<Uint8Array>), archive)
    try {
      await Promise.all([input, unpackEntries()])
    } finally {
      source.destroy()
      archive.destroy()
    }
    return
  }
  if (format !== 'ZIP') throw new CliError('Unknown archive format', EXIT.validation)
  const archive = await openPromise(file, { strictFileNames: true, validateEntrySizes: true })
  try {
    for await (const entry of archive.eachEntry()) {
      const path = join(target, validate(entry.fileName, entry.uncompressedSize))
      const mode = entry.externalFileAttributes >>> 16
      if (entry.fileName.endsWith('/')) {
        await mkdir(path, { recursive: true })
        continue
      }
      if ((mode & 0o170000) && (mode & 0o170000) !== 0o100000) throw new CliError('Unsupported zip entry', EXIT.validation)
      await mkdir(dirname(path), { recursive: true })
      await pipeline(await archive.openReadStreamPromise(entry), createWriteStream(path, {
        flags: 'wx', mode: mode & 0o111 ? 0o755 : 0o644
      }))
    }
  } finally { archive.close() }
}
