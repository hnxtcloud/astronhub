import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { registryUrl, sourceUrl, sourceKeys, type Sources } from './config'

const configurationHelp = 'Set the AstronHub site with astronhub config fetch --registry <AstronHub URL>, or pass --registry <npm URL> to install'

export async function fetchDependencySources(site?: string): Promise<Sources> {
  if (!site) {
    throw new CliError('Configure the AstronHub site first', EXIT.usage, { next: configurationHelp })
  }
  const url = new URL('api/v1/cli/dependency-sources', registryUrl(site))
  let response: Response
  try {
    response = await fetch(url, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000)
    })
  } catch {
    throw new CliError('Cannot reach AstronHub to fetch dependency sources', EXIT.network, { next: configurationHelp })
  }
  if (response.status === 404) {
    throw new CliError('AstronHub does not support dependency source discovery at this URL', EXIT.usage, { next: configurationHelp })
  }
  if (!response.ok) {
    throw new CliError(`AstronHub could not provide dependency sources (HTTP ${response.status})`, EXIT.network, { next: configurationHelp })
  }

  try {
    const result: unknown = await response.json()
    if (typeof result !== 'object' || result === null || !('code' in result) || result.code !== 0 || !('data' in result)) {
      throw new Error()
    }
    const { data } = result
    if (typeof data !== 'object' || data === null || !('npmRegistry' in data) || typeof data.npmRegistry !== 'string') {
      throw new Error()
    }
    const sources: Sources = { npmRegistry: '', mavenRepository: '', pypiIndex: '', goProxy: '' }
    for (const key of sourceKeys) {
      const value = (data as Record<string, unknown>)[key]
      if (value === undefined || value === '') continue
      if (typeof value !== 'string') throw new Error()
      sources[key] = sourceUrl(key, value)
    }
    return sources
  } catch {
    throw new CliError('AstronHub returned invalid dependency source settings', EXIT.usage, { next: configurationHelp })
  }
}
