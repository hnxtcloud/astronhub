import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto'
import { lstat, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { digest, readOptional } from './local-files'
import { invalid } from './manifest'

type Role = 'source' | 'review'
const metadataLimit = 4 * 1024 * 1024

export function keyId(key: KeyObject) {
  const publicKey = key.type === 'private' ? createPublicKey(key) : key
  return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex')
}

export async function generateKeys(directory: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  await writeFile(join(directory, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  await writeFile(join(directory, 'public.pem'), publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx', mode: 0o644 })
  return keyId(publicKey)
}

export async function readKey(path: string | undefined, option: 'signing-key' | 'trusted-source' | 'trusted-reviewer', directory?: string) {
  if (!path) throw new CliError('Supply --' + option + ' <PEM file>', EXIT.usage)
  const signing = option === 'signing-key'
  if (directory) {
    const file = await realpath(path).catch(() => invalid('Cannot read key for --' + option))
    const part = relative(await realpath(directory), file)
    if (!isAbsolute(part) && !part.startsWith('..' + sep)) invalid('Provide a key from outside the offline directory')
  }
  try {
    if ((await lstat(path)).size > 4096) invalid('Invalid key size')
    const pem = await readOptional(path)
    if (!pem?.startsWith(signing ? '-----BEGIN PRIVATE KEY-----' : '-----BEGIN PUBLIC KEY-----')) invalid('Invalid key format')
    const key = signing ? createPrivateKey(pem) : createPublicKey(pem)
    if (key.asymmetricKeyType !== 'ed25519') invalid('Invalid key type')
    return key
  } catch { invalid('Invalid Ed25519 key for --' + option) }
}

// Different signatures cover provenance and release approval. Public keys
// always come from the caller's trust store, never from the transferred files.
function message(role: Role, statement: unknown) {
  return Buffer.from('astronhub.offline.v1.' + role + '\n' + JSON.stringify(statement))
}

export function signed(role: Role, statement: unknown, key: KeyObject) {
  const signature = sign(null, message(role, statement), key).toString('base64')
  const raw = JSON.stringify({ statement, signature }, null, 2) + '\n'
  if (Buffer.byteLength(raw) > metadataLimit) invalid('Offline metadata is too large')
  return raw
}

export async function authenticated(directory: string, role: Role, key: KeyObject) {
  const path = join(directory, role + '.json')
  const file = await lstat(path).catch(() => invalid('Missing offline ' + role))
  if (!file.isFile() || file.size > metadataLimit) invalid('Invalid ' + role + ' metadata')
  const raw = await readOptional(path)
  if (!raw) invalid('Missing offline ' + role)
  let value: unknown
  try { value = JSON.parse(raw) } catch { invalid('Invalid offline ' + role) }
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
      !('statement' in value) || !('signature' in value) || typeof value.signature !== 'string' ||
      !/^[A-Za-z0-9+/]{86}==$/.test(value.signature)) invalid('Invalid offline ' + role)
  const signature = Buffer.from(value.signature, 'base64')
  // Make sure raw metadata reviewed by an operator cannot include ambiguous
  // duplicate JSON keys discarded by JSON.parse.
  if (raw !== JSON.stringify({ statement: value.statement, signature: value.signature }, null, 2) + '\n' ||
      signature.toString('base64') !== value.signature ||
      !verify(null, message(role, value.statement), key, signature)) invalid('Invalid offline ' + role + ' signature')
  return { statement: value.statement, sha256: digest(raw) }
}
