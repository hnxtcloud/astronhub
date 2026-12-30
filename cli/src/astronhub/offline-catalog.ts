import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { z } from 'zod'
import type { components } from '../../../web/src/api/generated/schema'
import { SkillHubClient } from '../clients/skillhub-client'
import { extractZip } from '../platform/archive'
import { readBoundedResponseBody } from '../platform/download'
import { snapshotSkillDirectory } from '../services/skill-fingerprint'
import { Catalog, parseResource } from './catalog'
import { invalid, reference, type Pin, type Requirement } from './manifest'
import { pluginPlan } from './plugin'
import { pluginHost } from './plugin-host'
import { download, selectPackage } from './software'
import { savePackage } from './software-archive'

type Schema = components['schemas']
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const asset = z.object({
  sha256, byteSize: z.number().int().positive().max(16 * 1024 ** 3), path: z.string().optional()
}).strict()
export const snapshot = z.object({
  id: z.string(), documents: z.array(z.object({
    path: z.string(), data: z.record(z.string(), z.unknown())
  }).strict()).max(3),
  skillVersionId: z.number().int().positive().optional(), asset: asset.optional()
}).strict()
export type Snapshot = z.infer<typeof snapshot>

// Store just the fields consumed by the installers. In particular, never
// persist a download session, a signed URL, a host command recipe or a token.
export async function capture(catalog: Catalog, entry: Requirement, pin: Pin, directory: string) {
  const ref = reference(entry)
  const documents: Snapshot['documents'] = []
  const record: Snapshot = { id: entry.id, documents }
  if (ref.kind === 'skill') {
    const client = catalog.skillClient()
    const { namespace, slug } = ref
    const release = await client.resolve(namespace, slug, pin.version)
    if (release.namespace !== namespace || release.slug !== slug || release.fingerprint !== pin.integrity ||
        release.version !== pin.version || !/^[a-z0-9][a-z0-9._+-]*$/i.test(pin.version)) invalid('Skill release changed')
    const bytes = await readBoundedResponseBody(await client.download(namespace, slug, pin.version))
    const stage = join(directory, randomUUID())
    await mkdir(stage, { mode: 0o700 })
    try {
      await extractZip(bytes, stage)
      if ((await snapshotSkillDirectory(stage)).fingerprint !== pin.integrity) invalid('Skill fingerprint mismatch')
    } finally { await rm(stage, { recursive: true, force: true }) }
    const hash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
    await writeFile(join(directory, hash), new Uint8Array(bytes), { flag: 'wx', mode: 0o600 })
      .catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error })
    record.skillVersionId = release.versionId
    record.asset = { sha256: hash, byteSize: bytes.byteLength }
  } else if (ref.kind === 'mcp') {
    const path = 'mcp-servers/' + ref.namespace + '/' + ref.slug + '/connection-profiles'
    const detail = await catalog.data<Schema['McpConnectionProfilesResponse']>(path)
    if ('localPackage' in detail && detail.localPackage != null) invalid('Local MCP packages cannot be exported as configuration-only snapshots')
    if (String(detail.revision) !== pin.version) invalid('MCP revision changed')
    const candidates = detail.profiles?.filter(p => p.configurationAvailable && p.transportType !== 'CUSTOM' &&
      (!entry.profile || p.profileKey === entry.profile)) ?? []
    if (candidates.length !== 1) invalid('Select an explicit MCP profile in the manifest')
    const { profileKey, transportType, commandTemplate, endpointTemplate, arguments: args, variables } = candidates[0]!
    if (variables?.some(v => v.secret && v.defaultValue != null)) invalid('Secret defaults are forbidden')
    const profile = { profileKey, transportType, commandTemplate, endpointTemplate, arguments: args, configurationAvailable: true,
      variables: variables?.map(({ name, required, secret, defaultValue }) => ({ name, required, secret, defaultValue })) }
    documents.push({ path, data: { revision: detail.revision, profiles: [profile] } })
  } else if (ref.kind === 'plugin') {
    const host = pluginHost(entry.agent)
    const plan = await pluginPlan(catalog, { ...ref, version: pin.version }, host)
    const { plugin, path, projectId, releaseId, securityAssessment, compatibility } = plan
    const { version, nativeVersion, name: nativeName, sha256: hash } = plugin
    const recipePath = path + '/install?runtime=' + host
    const recipe = await catalog.data<Schema['PluginInstallView']>(recipePath)
    if (hash !== pin.integrity || recipe.runtime !== host || recipe.nativeName !== nativeName ||
        recipe.sha256 !== hash || recipe.version !== version) invalid('Plugin distribution changed')
    documents.push(
      { path: path.slice(0, path.lastIndexOf('/')), data: { id: projectId, versions: [{ id: releaseId, version, runtimes: [host] }] } },
      { path, data: { id: releaseId, projectId, version, distributions: [{
        runtimeKey: host, nativeName, nativeVersion, sha256: hash, securityAssessment, compatibilityEvidence: compatibility
      }] } },
      { path: recipePath, data: { runtime: host, nativeName, version, sha256: hash } }
    )
    const url = path + '/download?runtime=' + host
    const file = join(directory, randomUUID())
    await savePackage(await catalog.request(url, 'GET', true), file, { sha256: hash })
    record.asset = { path: url, sha256: hash, byteSize: (await lstat(file)).size }
    await rename(file, join(directory, hash))
  } else {
    const source = 'name' in ref ? parseResource(entry.from ?? 'software:' + ref.name) : ref
    const { slug } = source
    const detail = await catalog.software(slug)
    const pkg = selectPackage(detail, { ...source, version: pin.version }, pin.packageId)
    const { sha256: hash, byteSize, packageId, format, version, fullVersion } = pkg
    if (pin.integrity !== hash || pin.packageId !== packageId) invalid('Software release changed')
    const original = detail.releases?.find(r => r.displayVersion === version)?.packages?.find(p => p.id === packageId)
    if (!original) invalid('Missing software package')
    const { targetOs, targetArch, targetDistro } = original
    documents.push({ path: 'software/apps/' + slug, data: { slug, status: 'PUBLISHED', releases: [
      { displayVersion: version, packages: [{ id: packageId, targetOs, targetArch, targetDistro, status: 'PUBLISHED',
        originalFullVersion: fullVersion, format, sha256: hash, byteSize }] }
    ] } })
    const file = join(directory, randomUUID())
    await download(catalog, pkg, file)
    await rename(file, join(directory, hash))
    record.asset = { path: 'software/downloads/' + hash, sha256: hash, byteSize }
  }
  return snapshot.parse(record)
}

async function fileResponse(directory: string, file: z.infer<typeof asset>) {
  const path = join(directory, file.sha256)
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size !== file.byteSize) invalid('Offline package changed during installation')
  // Node stream/web and Bun's global stream declarations differ in the reader type.
  const body = Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>
  return new Response(body, { headers: { 'content-length': String(file.byteSize) } })
}

// Every lookup is scoped to the project entry. Both API transports fail
// closed on a cache miss, even when the original registry is reachable.
export class OfflineCatalog extends Catalog {
  constructor(site: string, private readonly directory: string, private readonly entries: Snapshot[],
    private readonly pins: Pin[], private readonly index?: number) {
    super(site)
  }

  override forResource(id: string) {
    const index = this.entries.findIndex(entry => entry.id === id)
    if (index < 0 || this.pins[index]?.id !== id) invalid('Resource absent from offline catalog')
    return new OfflineCatalog(this.site, this.directory, this.entries, this.pins, index)
  }

  override async request(path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', binary = false) {
    if (this.index === undefined) invalid('Offline request requires a pinned resource')
    const { documents, asset } = this.entries[this.index]!
    const pin = this.pins[this.index]!
    if (method === 'POST' && pin.packageId && asset && path === 'software/packages/' + pin.packageId + '/download-sessions') {
      return Response.json({ code: 0, data: { sessionId: asset.sha256 } })
    }
    if (method !== 'GET') invalid('Offline catalog is read-only')
    if (binary && asset?.path === path) return fileResponse(this.directory, asset)
    const found = documents.find(doc => doc.path === path)
    if (!found || binary) invalid('Missing offline resource metadata')
    return Response.json({ code: 0, data: found.data })
  }

  override skillClient() {
    if (this.index === undefined) invalid('Offline skill request requires a pinned resource')
    const { asset, skillVersionId } = this.entries[this.index]!
    const { coordinate, version, integrity } = this.pins[this.index]!
    if (!asset || !skillVersionId) invalid('Missing offline Skill')
    const { namespace, slug } = parseResource(coordinate)
    const base = this.site + '/api/cli/v1/skills/' + namespace + '/' + slug
    const offlineFetch = async (input: RequestInfo | URL) => {
      if (input === base + '/resolve?version=' + encodeURIComponent(version)) {
        return Response.json({ code: 0, data: { namespace, slug, version, fingerprint: integrity,
          versionId: skillVersionId, downloadUrl: '' } })
      }
      if (input === base + '/versions/' + version + '/download') {
        // Skills normally authenticate the extracted tree. The offline review
        // additionally binds the exact ZIP bytes consumed by the installer.
        const bytes = await readBoundedResponseBody(await fileResponse(this.directory, asset))
        if (createHash('sha256').update(new Uint8Array(bytes)).digest('hex') !== asset.sha256) {
          invalid('Offline Skill archive changed during installation')
        }
        return new Response(bytes)
      }
      invalid('Missing offline Skill release')
    }
    return new SkillHubClient(this.site, undefined, offlineFetch as typeof fetch)
  }
}
