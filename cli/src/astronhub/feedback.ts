import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { components } from '../../../web/src/api/generated/schema'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import type { Catalog } from './catalog'
import { configPath } from './config'
import { digest, writeAtomic } from './local-files'
import { invalid, organization, reference, type Pin, type Requirement } from './manifest'

type Schema = components['schemas']
const uuid = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
const identifier = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
const coordinate = z.string().max(256).refine(value => {
  try { return reference({ ref: value, id: 'resource', needs: [] }).coordinate === value } catch { return false }
})
const failure = z.enum(['INSTALL', 'VERIFY', 'POLICY'])
const entry = z.object({
  id: identifier, coordinate, version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,127}$/),
  needs: z.array(identifier).max(100), applied: z.boolean(), source: coordinate.optional(), failure: failure.optional()
}).strict()
const report = z.object({
  reportId: uuid, deploymentId: uuid, action: z.enum(['setup', 'sync', 'repair', 'use']),
  entries: z.array(entry).max(200)
}).strict().refine(value => {
  const prior = new Set<string>()
  if (value.action === 'use' && (value.entries.length !== 1 || value.entries[0]!.applied || value.entries[0]!.failure)) return false
  if (value.entries.filter(item => item.failure).length > 1) return false
  for (const item of value.entries) {
    if (prior.has(item.id) || new Set(item.needs).size !== item.needs.length || item.needs.some(id => !prior.has(id))) return false
    if (item.source && (!item.source.startsWith('software:') || !/^(tool|runtime):/.test(item.coordinate))) return false
    prior.add(item.id)
  }
  return true
})
const budget = z.object({
  coordinate, license: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.+ -]{0,79}$/),
  seats: z.number().int().min(0).max(2147483647),
  costCenter: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), currency: z.string().regex(/^[A-Z]{3}$/),
  unitCostMinor: z.number().int().min(0).max(1_000_000_000), revision: z.number().int().min(0).safe()
}).strict()
const receipt = z.object({ reportId: uuid, recordedAt: z.string().min(1), replayed: z.boolean() })

function base(orgId: string) {
  if (!organization.safeParse({ id: orgId }).success) invalid('Invalid feedback organization')
  return 'cli/organizations/' + orgId + '/feedback/'
}

async function send(catalog: Catalog, orgId: string, value: unknown) {
  const body = report.safeParse(value)
  if (!body.success) invalid('Invalid feedback report. Check ids, resource coordinates, failure and dependency order')
  const result = receipt.safeParse(await catalog.data<Schema['DeploymentReceipt']>(base(orgId) + 'reports', 'POST', body.data))
  if (!result.success || result.data.reportId !== body.data.reportId) invalid('Invalid deployment receipt')
  return result.data
}

type FeedbackOptions = { coordinate?: string; file?: string; yes?: boolean }

async function readBounded(path: string, limit: number) {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (!stat) return undefined
  if (!stat.isFile() || stat.size > limit) invalid('Expected a regular feedback file up to ' + limit + ' bytes')
  const chunks: Buffer[] = []
  for await (const chunk of createReadStream(path, { end: limit })) chunks.push(chunk)
  const contents = Buffer.concat(chunks)
  if (contents.length > limit) invalid('Feedback file grew beyond the allowed size')
  return contents.toString('utf8')
}

export async function feedbackCommand(catalog: Catalog, action: string, orgId: string, options: FeedbackOptions) {
  const path = base(orgId)
  if (action === 'summary' && !options.file && !options.coordinate) return catalog.data<Schema['Summary']>(path + 'summary')
  if (action === 'impact' && !options.file && options.coordinate && coordinate.safeParse(options.coordinate).success) {
    return catalog.data<Schema['Impact']>(path + 'impact?coordinate=' + encodeURIComponent(options.coordinate))
  }
  if (['report', 'budget'].includes(action) && !options.coordinate && options.file) {
    if (!options.yes) throw new CliError('Confirm feedback submission with --yes', EXIT.usage)
    const raw = await readBounded(options.file, action === 'report' ? 2 * 1024 * 1024 : 4096)
    if (!raw) invalid('Missing or empty feedback file')
    let input: unknown
    try { input = JSON.parse(raw) } catch { invalid('Invalid feedback JSON') }
    if (action === 'report') return send(catalog, orgId, input)
    const body = budget.safeParse(input)
    if (!body.success) invalid('Invalid license, seat limit, cost center, currency, unit price or revision')
    return catalog.data<Schema['Terms']>(path + 'budgets', 'PUT', body.data)
  }
  throw new CliError('Use feedback summary, impact --coordinate, report --file or budget --file', EXIT.usage)
}

type Org = z.infer<typeof organization>

// The random alias is local to the registry, organization, project and checkout. No filesystem path leaves the CLI.
async function deploymentId(site: string, org: Org) {
  const key = digest(JSON.stringify([site, org.id, org.project, process.cwd()]))
  const file = join(dirname(configPath()), 'deployments', key)
  const previous = await readBounded(file, 36)
  if (previous !== undefined) return uuid.parse(previous)
  const alias = randomUUID()
  await writeAtomic(file, alias, undefined)
  return alias
}

export async function reportDeployment(
  catalog: Catalog, org: Org, action: 'setup' | 'sync' | 'repair',
  entries: readonly Requirement[], pins: readonly Pin[], applied: readonly string[],
  failed?: { id: string; reason: z.infer<typeof failure> }
) {
  try {
    if (pins.length !== entries.length || (failed && !entries.some(item => item.id === failed.id))) invalid('Incomplete report')
    const records = entries.map((item, index) => {
      const pin = pins[index]!
      const ref = reference(item)
      if (pin.id !== item.id || pin.coordinate !== ref.coordinate) invalid('Receipt resource changed')
      const program = ref.kind === 'tool' || ref.kind === 'runtime'
      return {
        id: item.id, coordinate: pin.coordinate, version: pin.version, needs: [...new Set(item.needs)],
        applied: applied.includes(item.id),
        ...(program ? { source: item.from ?? 'software:' + ref.name } : {}),
        ...(failed?.id === item.id ? { failure: failed.reason } : {})
      }
    })
    const result = await send(catalog, org.id, {
      reportId: randomUUID(), deploymentId: await deploymentId(catalog.site, org), action, entries: records
    })
    return { recorded: true, ...result }
  } catch {
    // An unavailable reporting endpoint must not change a verified result or hide the installer's original error.
    return { recorded: false, warning: 'Deployment feedback was not confirmed. Check connectivity and permissions.' }
  }
}
