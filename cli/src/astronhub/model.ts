import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { stringify } from 'smol-toml'
import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { aiService, invalid, modelKey } from './ai-service'
import { digest, readOptional, writeAtomic } from './local-files'

const model = z.object({
  id: z.string().min(1).max(512).regex(/^[^\p{Cc}]+$/u), object: z.string().optional(),
  owned_by: z.string().nullable().optional(), created: z.number().optional(),
  supported_endpoint_types: z.array(z.string()).nullable().optional()
})
const quota = z.object({
  total_granted: z.number(), total_used: z.number(), total_available: z.number(),
  unlimited_quota: z.boolean(), expires_at: z.number().optional(),
  user_quota: z.object({ total_available: z.number(), total_used: z.number() }).optional()
})
type Options = { agent?: string; yes?: boolean; dryRun?: boolean; probe?: boolean }

async function configure(id: string, endpoint: string, options: Options) {
  const provider = { name: 'AstronHub New API', base_url: endpoint, env_key: modelKey, wire_api: 'responses' }
  const result = { ok: true, id, endpoint, envKey: modelKey, dryRun: Boolean(options.dryRun) }
  if (options.agent === 'generic') return { ...result, changed: false, provider }
  if (options.agent !== 'codex') throw new CliError('Select --agent codex or generic', EXIT.usage)
  const path = join(resolve(process.env.CODEX_HOME || join(homedir(), '.codex')), 'astronhub.config.toml')
  const body = stringify({ model: id, model_provider: 'astronhub', model_providers: { astronhub: provider } })
  const marker = '# Managed by AstronHub '
  const text = marker + digest(body) + '\n' + body
  const previous = await readOptional(path)
  if (previous !== undefined) {
    const normalized = previous.replaceAll('\r\n', '\n')
    const end = normalized.indexOf('\n')
    if (end < 0 || normalized.slice(0, end) !== marker + digest(normalized.slice(end + 1))) {
      invalid('Existing Codex profile is unmanaged or has local changes')
    }
  }
  const plan = { ...result, path, profile: 'astronhub', provider }
  if (options.dryRun || previous === text) return { ...plan, changed: false }
  if (!options.yes) throw new CliError('Confirm Codex profile creation with --yes', EXIT.usage, plan)
  await writeAtomic(path, text, previous)
  return { ...plan, changed: true }
}

export async function modelCommand(action: string, id: string | undefined, options: Options) {
  if (!['list', 'info', 'use', 'current', 'configure', 'check', 'quota'].includes(action) ||
      (id && ['list', 'current', 'quota'].includes(action)) || (action !== 'check' && options.probe) ||
      (action !== 'configure' && options.agent) || (action === 'use' && !id)) {
    throw new CliError('Use model list, info [id], use <id>, current, configure, check or quota', EXIT.usage)
  }
  const service = await aiService('new-api')
  if (action === 'quota') {
    const usage = quota.safeParse(await service.request('quota'))
    if (!usage.success) invalid('New API quota data is unavailable')
    return { ok: true, quota: usage.data }
  }
  const models = z.array(model).safeParse(await service.request('models'))
  if (!models.success) invalid('Invalid New API model list')
  if (action === 'list') return { ok: true, items: models.data }
  const key = await service.current(id)
  const item = models.data.find(m => m.id === key)
  if (!item) invalid('Model is absent from the authorized catalog')
  if (action === 'configure') return configure(key, service.endpoint, options)
  if (action === 'use') return { ok: true, ...await service.choose(key, Boolean(options.dryRun)), item }
  if (action === 'check') {
    if (!options.probe) return { ok: true, id: key, verified: 'catalog' }
    const preview = { id: key, endpoint: service.endpoint + '/responses', mayConsumeQuota: true }
    if (options.dryRun) return { ...preview, ok: true, dryRun: true }
    if (!options.yes) throw new CliError('A live model probe can consume quota. Confirm with --yes', EXIT.usage, preview)
    const value = await service.request('responses', { model: key, input: 'Reply OK.', max_output_tokens: 16, store: false })
    const response = z.object({ status: z.literal('completed'), output: z.array(z.unknown()).min(1) }).safeParse(value)
    if (!response.success) invalid('The model did not complete the Responses API probe')
    return { ...preview, ok: true, verified: 'responses' }
  }
  return { ok: true, item, endpoint: service.endpoint }
}
