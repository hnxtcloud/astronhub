import { lstat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { AgentCandidate } from '../agents/types'
import { InventoryStore } from '../stores/inventory-store'
import { installSkill } from '../services/install-service'
import { removeLocalSkill } from '../services/remove-service'
import { snapshotSkillDirectory } from '../services/skill-fingerprint'
import { planSkillUpgrades } from '../services/upgrade-service'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import type { Catalog, Resource } from './catalog'
import { bindResourcePlan, resourceRevision, stalePlan } from './resource-plan'

function within(root: string, path: string) {
  const rel = relative(root, path)
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

// Keep legacy multi-target previews. A confirmed plan always selects a single installation.
export async function skillPlan(catalog: Catalog, resource: Resource, operation: 'install' | 'update' | 'repair' | 'uninstall',
  options: { expectPlanSha256?: string; dryRun?: boolean; yes?: boolean; check?: boolean; force?: boolean; agent?: string | string[] },
  candidates?: AgentCandidate[]) {
  const { namespace, slug, coordinate } = resource
  const { site } = catalog
  const expected = options.expectPlanSha256
  const store = new InventoryStore()
  const lookup = async () => (await store.read()).items.find(item =>
    item.registry === site && item.namespace === namespace && item.slug === slug)
  const record = await lookup()
  const agents = options.agent ? [options.agent].flat() : undefined
  const matches = record?.targets.filter(t => !agents || agents.includes(t.agent)) ?? []
  if (options.force || (candidates ?? matches).length !== 1) {
    if (expected !== undefined) stalePlan()
    return undefined
  }
  const selected = candidates?.[0] ?? matches[0]!
  const path = join(selected.rootDir, slug)
  const host = selected.agent
  if (!candidates && matches[0]?.installDir !== path) stalePlan()
  const scope = candidates?.[0]?.scope ?? (within(process.cwd(), path) ? 'project' : 'user')
  if (scope === 'user' && !candidates && !within(homedir(), path)) stalePlan()
  const identity = { site, coordinate, path, host, scope }
  const state = async () => {
    const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (info && !info.isDirectory()) stalePlan()
    const root = scope === 'project' ? process.cwd() : homedir()
    const rootPath = await realpath(root)
    let physical = rootPath
    if (!within(root, path)) stalePlan()
    for (const part of relative(root, path).split(sep)) {
      physical = join(physical, part)
      const actual = await realpath(physical).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
      if (actual && actual !== physical) stalePlan()
    }
    const fingerprint = info ? (await snapshotSkillDirectory(path)).fingerprint : null
    return { record: await lookup(), fingerprint, physical }
  }
  const current = await state()
  if (resourceRevision(current.record) !== resourceRevision(record)) stalePlan()
  if (!candidates && (!record?.fingerprint || (current.fingerprint && current.fingerprint !== record.fingerprint))) stalePlan()
  const client = catalog.skillClient()
  const update = operation === 'update' ? (await planSkillUpgrades({
    coordinates: [coordinate.slice(6)], registry: site, agents, force: false,
    tokenForRegistry: async registry => catalog.credentialForSite(registry)
  })).items[0] : undefined
  if (operation === 'update' && (!update?.resolved || update.action === 'blocked')) stalePlan()
  const missing = operation === 'repair' && !current.fingerprint
  const resolved = update?.resolved ?? (operation === 'install' || missing
    ? await client.resolve(namespace, slug, missing ? record?.version : resource.version) : undefined)
  if (resolved && (resolved.namespace !== namespace || resolved.slug !== slug || !resolved.fingerprint ||
    (resource.version && resolved.version !== resource.version) ||
    (missing && (record?.version !== resolved.version || record.fingerprint !== resolved.fingerprint)))) stalePlan()
  const version = resolved?.version ?? record?.version
  const fingerprint = resolved?.fingerprint ?? record?.fingerprint
  const intent = { operation, version, fingerprint, versionId: resolved?.versionId, requested: resource.version }
  const binding = bindResourcePlan(identity, current, intent, expected)
  const verifyLockedPlan = async () => {
    if (resourceRevision(await state()) !== binding.revision) stalePlan()
  }
  const changed = operation === 'repair' ? missing : operation === 'update' ? update?.action === 'upgrade' : true
  const dryRun = Boolean(options.dryRun || options.check)
  const targets = operation === 'repair' && !missing ? [] : [{ host, path, scope, agent: host, dir: path, namespace, existed: !!current.fingerprint }]
  const plan = { ok: true, ...identity, ...binding, operation, version, fingerprint, targets, dryRun,
    ...(operation === 'install' ? { detail: { namespace, slug, version, fingerprint, versionId: resolved?.versionId } } : {}),
    ...(update ? { check: dryRun, items: [{ coordinate: update.coordinate, currentVersion: update.currentVersion,
      remoteVersion: version, action: update.action, targets: update.targets }] } : {}) }
  if (dryRun || !changed) return { ...plan, changed: false }
  if (expected === undefined) stalePlan()
  if (missing && !options.yes) throw new CliError('Confirm restoration with --yes', EXIT.usage)
  if (operation === 'uninstall') {
    await removeLocalSkill({ registry: site, namespace, slug, agents: [host], protectChanges: true, verifyLockedPlan })
  } else {
    if (!resolved) stalePlan()
    await installSkill({ registry: site, namespace, slug, client, resolved, verifyLockedPlan,
      targets: [{ agent: host, rootDir: selected.rootDir, scope, source: 'explicit' }],
      force: Boolean(update), expectedTargetFiles: update?.expectedTargetFiles, requireExistingTargets: Boolean(update) })
  }
  return { ...plan, changed: true, revision: resourceRevision(await state()) }
}
