import { z } from 'zod'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { aiService, invalid } from './ai-service'

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/)
const knowledgeBase = z.object({
  id: identifier, name: z.string(), description: z.string().nullable().optional(),
  type: z.string().optional(), knowledge_count: z.number().optional(),
  created_at: z.string().nullable().optional(), updated_at: z.string().nullable().optional()
})
const passage = z.object({
  id: z.string(), content: z.string(), score: z.number().optional(),
  knowledge_id: z.string().optional(), knowledge_title: z.string().optional(),
  knowledge_base_id: z.string().optional(), chunk_index: z.number().optional()
})
type Options = { kb?: string; limit?: number; dryRun?: boolean }

export async function knowledgeCommand(action: string, args: string[], options: Options) {
  const search = action === 'search'
  if (!['list', 'info', 'connect', 'current', 'search'].includes(action) ||
      (['list', 'current'].includes(action) && args.length) || (!search && (args.length > 1 || options.kb || options.limit !== undefined)) ||
      (action === 'connect' && !args.length)) {
    throw new CliError('Use kb list, info [id], connect <id>, current or search <query> [--kb <id>]', EXIT.usage)
  }
  const service = await aiService('weknora')
  if (action === 'list') {
    const items = z.array(knowledgeBase).safeParse(await service.request('knowledge-bases'))
    if (!items.success) invalid('Invalid WeKnora knowledge base list')
    return { ok: true, items: items.data }
  }
  const id = await service.current(search ? options.kb : args[0])
  if (!identifier.safeParse(id).success) throw new CliError('Invalid knowledge base id', EXIT.usage)
  if (search) {
    const query = args.join(' ').trim()
    const limit = Number(options.limit ?? 10)
    if (!query || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new CliError('Specify search text and an optional limit from 1 to 100', EXIT.usage)
    }
    if (options.dryRun) return { ok: true, dryRun: true, id, limit }
    const result = await service.request('knowledge-search', { query, knowledge_base_id: id })
    const chunks = z.array(passage).safeParse(result)
    if (!chunks.success || chunks.data.some(chunk => chunk.knowledge_base_id && chunk.knowledge_base_id !== id)) {
      invalid('Invalid or out-of-scope WeKnora results')
    }
    return { ok: true, id, items: chunks.data.slice(0, limit) }
  }
  const item = knowledgeBase.safeParse(await service.request('knowledge-bases/' + encodeURIComponent(id)))
  if (!item.success || item.data.id !== id) invalid('Invalid WeKnora knowledge base response')
  if (action === 'connect') return { ok: true, ...await service.choose(id, Boolean(options.dryRun)), item: item.data }
  return { ok: true, item: item.data, endpoint: service.endpoint }
}
