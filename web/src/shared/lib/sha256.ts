import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    return bytesToHex(new Uint8Array(await subtle.digest('SHA-256', bytes)))
  }

  // Browser Web Crypto is unavailable on ordinary HTTP origins.
  return bytesToHex(sha256(new Uint8Array(bytes)))
}
