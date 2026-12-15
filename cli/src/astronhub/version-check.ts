import { gt, parse } from 'semver'
import { name as packageName } from '../../astronhub/package.json'
import { defaultSkillRegistry, readConfig, registryUrl, resolveConfiguredSkillRegistry } from './config'

const archiveDirectory = 'registry/cli'

export async function checkCliVersion(current: string, siteOverride?: string): Promise<string | undefined> {
  try {
    const config = await readConfig()
    const site = resolveConfiguredSkillRegistry(config, siteOverride)
    const configuredNpmRegistry = process.env.ASTRONHUB_CLI_NPM_REGISTRY?.trim() || config.cliNpmRegistry
    const npmRegistry = configuredNpmRegistry
      || (!site && (process.env.npm_config_registry || process.env.NPM_CONFIG_REGISTRY))
    const base = registryUrl(npmRegistry || site || defaultSkillRegistry)
    const metadataPath = npmRegistry ? `${packageName}/latest` : `${archiveDirectory}/${packageName}/latest.json`
    const token = configuredNpmRegistry && process.env.ASTRONHUB_CLI_NPM_TOKEN?.trim()
    const response = await fetch(new URL(metadataPath, base), {
      headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(1_000)
    })
    if (!response.ok) {
      await response.body?.cancel()
      return undefined
    }
    const metadata: unknown = await response.json()
    if (typeof metadata !== 'object' || metadata === null || !('version' in metadata) || typeof metadata.version !== 'string') {
      return undefined
    }
    const latest = parse(metadata.version)
    if (!latest || !gt(latest, current)) return undefined

    const version = latest.build.length ? `${latest.version}+${latest.build.join('.')}` : latest.version
    const source = npmRegistry
      ? `Install ${packageName}@${version} from ${base}`
      : `Download ${new URL(`${archiveDirectory}/${packageName}-${version}.tgz`, base).href}`
    return `${packageName} update available: ${current} → ${version}\n${source}`
  } catch {
    // Older servers, invalid metadata and network errors must leave commands usable.
    return undefined
  }
}
