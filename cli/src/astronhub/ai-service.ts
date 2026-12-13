import { dirname, join } from 'node:path'
import { z } from 'zod'
import { readBoundedResponseBody } from '../platform/download'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { configPath, readConfig, registryUrl } from './config'
import { digest, readOptional, writeAtomic } from './local-files'

type Service = 'new-api' | 'weknora'
export const modelKey = 'ASTRONHUB_NEW_API_KEY'
export const knowledgeKey = 'ASTRONHUB_WEKNORA_KEY'
const selected = z.object({ id: z.string().min(1), endpoint: z.string() }).strict()
const envelope = z.object({ success: z.boolean().optional(), data: z.unknown() })

export function invalid(message: string): never { throw new CliError(message, EXIT.validation) }

export async function aiService(kind: Service) {
  const model = kind === 'new-api'
  const config = await readConfig()
  const url = model ? process.env.ASTRONHUB_NEW_API_URL || config.newApiUrl : process.env.ASTRONHUB_WEKNORA_URL || config.weknoraUrl
  if (!url) throw new CliError('Configure ' + (model ? 'newApiUrl' : 'weknoraUrl') + ' first', EXIT.usage)
  const root = registryUrl(url).replace(model ? /\/v1\/$/ : /\/api\/v1\/$/, '/')
  const endpoint = root + (model ? 'v1' : 'api/v1')
  const envKey = model ? modelKey : knowledgeKey
  const file = join(dirname(configPath()), 'services', kind, digest(endpoint) + '.json')

  async function current(id?: string) {
    if (id) return id
    const raw = await readOptional(file)
    if (!raw) throw new CliError(model ? 'Choose a model with model use' : 'Choose a knowledge base with kb connect', EXIT.usage)
    const value = selected.safeParse(JSON.parse(raw))
    if (!value.success || value.data.endpoint !== endpoint) invalid('Invalid local selection for ' + kind)
    return value.data.id
  }

  async function choose(id: string, dryRun: boolean) {
    const raw = await readOptional(file)
    const text = JSON.stringify({ id, endpoint })
    if (raw !== undefined && !selected.safeParse(JSON.parse(raw)).success) invalid('Invalid local selection for ' + kind)
    if (!dryRun && text !== raw) await writeAtomic(file, text, raw)
    return { changed: !dryRun && raw !== text, endpoint, id, dryRun }
  }

  async function request(path: string, body?: Record<string, unknown>) {
    const token = process.env[envKey]
    if (!token) throw new CliError('Supply ' + envKey + ' in the environment', EXIT.auth)
    const headers: Record<string, string> = model ? { Authorization: 'Bearer ' + token } : { 'X-API-Key': token }
    const url = model && path === 'quota' ? root + 'api/usage/token/' : endpoint + '/' + path
    let response: Response
    try {
      response = await fetch(url, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { ...headers, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
    } catch { throw new CliError('Cannot reach ' + kind, EXIT.network) }
    if (!response.ok) {
      await response.body?.cancel()
      throw new CliError(kind + ' returned HTTP ' + response.status,
        [401, 403].includes(response.status) ? EXIT.auth : EXIT.network, { status: response.status })
    }
    let value: unknown
    try {
      const text = new TextDecoder().decode(await readBoundedResponseBody(response, 8 * 1024 * 1024))
      value = JSON.parse(text)
    } catch { invalid('Invalid or oversized ' + kind + ' response') }
    if (model && path === 'responses') return value
    const result = envelope.safeParse(value)
    if (!result.success || result.data.success === false || !('data' in result.data)) invalid(kind + ' did not return a successful result')
    return result.data.data
  }

  return { endpoint, envKey, current, choose, request }
}
