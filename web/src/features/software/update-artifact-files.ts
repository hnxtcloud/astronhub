import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { UpdateRelease } from '@/api/software-updates'
import type { SoftwarePackage } from '@/api/types'

export function matchesTarget(snapshot: UpdateRelease, pkg: SoftwarePackage) {
  if (pkg.status !== 'PUBLISHED' || !pkg.confirmedBy || pkg.targetOs.toUpperCase() !== snapshot.targetOs ||
      pkg.targetArch.toUpperCase() !== snapshot.targetArch) return false
  return matchesFormat(snapshot, pkg.format.toUpperCase())
}

export function matchesFormat(snapshot: UpdateRelease, format: string) {
  if (snapshot.protocol === 'BAIZE') return format === 'ZIP'
  if (snapshot.targetOs === 'WINDOWS') return format === 'EXE'
  return snapshot.targetOs === 'MACOS' && (format === 'ZIP' || format === 'DMG')
}

export function artifactRole(file: File) {
  if (/\.(exe|msi|zip|dmg|deb|rpm|tar\.gz|tar\.xz)$/i.test(file.name)) return 'INSTALLER'
  if (/\.(yaml|yml|json)$/i.test(file.name)) return 'METADATA'
  if (/\.blockmap$/i.test(file.name)) return 'BLOCKMAP'
  if (/\.(sha256|sha512)$/i.test(file.name)) return 'CHECKSUM'
  if (/\.(sig|asc)$/i.test(file.name)) return 'SIGNATURE'
  return 'OTHER'
}

// Hash only a bounded slice at a time. A local installer never goes to the auxiliary upload endpoint.
export async function installerDigest(file: File) {
  const digest = sha256.create()
  const chunk = 4 * 1024 * 1024
  for (let offset = 0; offset < file.size; offset += chunk) {
    digest.update(new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer()))
  }
  return bytesToHex(digest.digest())
}

function relativeReference(raw: unknown) {
  if (typeof raw !== 'string' || /%2f|%5c/i.test(raw)) throw Error()
  const path = decodeURIComponent(raw)
  if (/[\\%?#:]/.test(path) || path.split('/').some(part => !part.trim() || part === '.' || part === '..')) throw Error()
  return path
}

// These are editable suggestions. The server validates the original manifest against stored bytes.
export async function installerReferences(file: File, snapshot: UpdateRelease): Promise<string[]> {
  if (file.size > 2 * 1024 * 1024) throw Error()
  const text = await file.text()
  const metadata: unknown = snapshot.protocol === 'BAIZE'
    ? JSON.parse(text)
    : (await import('yaml')).parse(text, { maxAliasCount: 0 })
  if (!metadata || typeof metadata !== 'object' || !('version' in metadata) || metadata.version !== snapshot.machineVersion) throw Error()
  if (snapshot.protocol === 'BAIZE' && 'package' in metadata) return [relativeReference(metadata.package)]
  if (!('files' in metadata) || !Array.isArray(metadata.files) || !metadata.files.length) throw Error()
  return metadata.files.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || !('url' in entry)) throw Error()
    return relativeReference(entry.url)
  })
}
