import { gt, parse } from 'semver'
import { z } from 'zod'
import { name as packageName } from '../../astronhub/package.json'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { defaultSkillRegistry, readConfig, registryUrl, resolveConfiguredSkillRegistry } from './config'

const archiveDirectory = 'registry/cli'

// Bind the token to the configured npm source, including its deployment prefix.
// The returned result can be logged without exposing credentials.
export async function latestCliRelease(current: string, siteOverride?: string, background = false) {
  const config = await readConfig()
  const site = resolveConfiguredSkillRegistry(config, siteOverride)
  // Only self-update's explicit site overrides the dedicated CLI npm registry.
  const configured = siteOverride && !background ? undefined : process.env.ASTRONHUB_CLI_NPM_REGISTRY?.trim() || config.cliNpmRegistry
  const npmRegistry = configured || (!site && (process.env.npm_config_registry || process.env.NPM_CONFIG_REGISTRY))
  const base = registryUrl(npmRegistry || site || defaultSkillRegistry)
  const token = configured && process.env.ASTRONHUB_CLI_NPM_TOKEN?.trim()
  const metadataPath = npmRegistry ? `${packageName}/latest` : `${archiveDirectory}/${packageName}/latest.json`

  async function fetchBytes(url: URL, limit: number, timeout: number, accept: string) {
    if (!url.href.startsWith(base) || url.username || url.password || url.hash || url.search ||
        /%2f|%5c/i.test(url.pathname)) throw new CliError('Unexpected CLI download location', EXIT.validation)
    try {
      const response = await fetch(url, {
        headers: { accept, ...(token ? { authorization: `Bearer ${token}` } : {}) },
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout)
      })
      if (response.status !== 200 || !response.body) {
        await response.body?.cancel()
        throw new CliError(`CLI release request failed (HTTP ${response.status})`,
          [401, 403].includes(response.status) ? EXIT.auth : EXIT.network, { registry: base })
      }
      const chunks: Uint8Array[] = []
      let size = 0
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return Buffer.concat(chunks)
        size += value.byteLength
        if (size > limit) {
          await reader.cancel()
          throw new CliError('CLI release response exceeds size limit', EXIT.validation)
        }
        chunks.push(value)
      }
    } catch (error) {
      if (error instanceof CliError) throw error
      throw new CliError('Cannot fetch the CLI release. Check the registry and connection', EXIT.network, { registry: base })
    }
  }

  const bytes = await fetchBytes(new URL(metadataPath, base), 1024 * 1024, background ? 1000 : 15000, 'application/json')
  const invalid = new CliError('Invalid CLI release metadata', EXIT.validation, { registry: base })
  let data: unknown
  try { data = JSON.parse(bytes.toString('utf8')) } catch { throw invalid }
  const parsed = z.object({
    version: z.string(), name: z.literal(packageName).optional(),
    sha256: z.string().optional(), byteSize: z.number().int().positive().optional(),
    dist: z.object({ tarball: z.string().optional(), integrity: z.string().optional() }).optional()
  }).safeParse(data)
  if (!parsed.success) throw invalid
  const metadata = parsed.data
  const latest = parse(metadata.version)
  if (!latest) throw invalid
  const version = latest.build.length ? `${latest.version}+${latest.build.join('.')}` : latest.version
  const siteArchive = new URL(`${archiveDirectory}/${packageName}-${version}.tgz`, base)
  return {
    base, version, updateAvailable: gt(latest, current),
    source: npmRegistry ? `Install ${packageName}@${version} from ${base}` : `Download ${siteArchive.href}`,
    async download() {
      const maxSize = 32 * 1024 * 1024
      if (npmRegistry) {
        const { integrity, tarball } = metadata.dist ?? {}
        if (!tarball || !integrity || !/^sha(256|512)-[A-Za-z0-9+/]+=*$/.test(integrity)) throw invalid
        let url: URL
        try { url = new URL(tarball, base) } catch { throw invalid }
        return { bytes: await fetchBytes(url, maxSize, 120000, '*/*'), integrity }
      }
      if (!metadata.sha256 || !/^[a-f0-9]{64}$/i.test(metadata.sha256) || !metadata.byteSize || metadata.byteSize > maxSize) {
        throw new CliError('CLI update requires a site publishing SHA-256 and byteSize in latest.json', EXIT.validation)
      }
      const archive = await fetchBytes(siteArchive, metadata.byteSize, 120000, '*/*')
      if (archive.length !== metadata.byteSize) throw new CliError('CLI package size mismatch', EXIT.validation)
      return { bytes: archive, integrity: 'sha256-' + Buffer.from(metadata.sha256, 'hex').toString('base64') }
    }
  }
}

export async function checkCliVersion(current: string, siteOverride?: string): Promise<string | undefined> {
  try {
    const release = await latestCliRelease(current, siteOverride, true)
    if (!release.updateAvailable) return undefined
    const hint = siteOverride ? 'Use xthub self-update with the same update source' : 'Run xthub self-update'
    return `${packageName} update available: ${current} → ${release.version}\n${hint}\n${release.source}`
  } catch {
    // Older servers, invalid metadata and network errors must leave commands usable.
    return undefined
  }
}
