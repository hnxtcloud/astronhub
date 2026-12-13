import { homedir } from 'node:os'
import { join } from 'node:path'
import { lstat } from 'node:fs/promises'
import { allProfiles } from '../agents/detector'
import { SkillHubClient } from '../clients/skillhub-client'
import { installSkill } from '../services/install-service'
import { planSkillUpgrades, executeSkillUpgradePlan } from '../services/upgrade-service'
import { snapshotSkillDirectory } from '../services/skill-fingerprint'
import { InventoryStore } from '../stores/inventory-store'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { parseResource, type Catalog, type Resource } from './catalog'
import { listMcp, manageMcp } from './mcp'
import { targetFor } from './mcp-config'
import { listPlugins, managePlugin } from './plugin'
import { manageSoftware } from './software'
import { listSoftware } from './software-store'
import { listPrograms } from './toolchain-store'

async function skills(site: string) {
  const result = []
  for (const item of (await new InventoryStore().read()).items) {
    if (item.registry !== site) continue
    for (const target of item.targets) {
      const actual = await snapshotSkillDirectory(target.installDir).catch(() => undefined)
      const status = !actual ? 'missing' : item.fingerprint && actual.fingerprint !== item.fingerprint ? 'modified' : 'ok'
      result.push({
        coordinate: `skill:@${item.namespace}/${item.slug}`, host: target.agent, version: item.version,
        path: target.installDir, installedAt: target.installedAt, status, fingerprint: item.fingerprint
      })
    }
  }
  return result
}

export async function inventory(site: string) {
  return [
    ...await skills(site), ...await listSoftware(site), ...await listPlugins(site), ...await listMcp(site),
    ...await listPrograms(site)
  ]
}

export async function repairSkill(catalog: Catalog, ref: Resource, options: {
  agent?: string | string[]; dryRun?: boolean; yes?: boolean
}) {
  const { namespace, slug, coordinate } = ref
  const record = (await new InventoryStore().read()).items.find(item =>
    item.registry === catalog.site && item.namespace === namespace && item.slug === slug)
  const agents = options.agent && [options.agent].flat()
  const targets = record?.targets.filter(t => !agents || agents.includes(t.agent))
  if (!record?.fingerprint || !targets?.length) throw new CliError('No matching Skill installation baseline', EXIT.validation)
  const missing = []
  for (const target of targets) {
    const path = join(target.rootDir, slug)
    if (path !== target.installDir) throw new CliError('Inconsistent Skill target', EXIT.validation)
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (!stat) missing.push(target)
    else if (!stat.isDirectory() || (await snapshotSkillDirectory(path)).fingerprint !== record.fingerprint) {
      throw new CliError('Skill has local changes', EXIT.validation, { path })
    }
  }
  const plan = { ok: true, operation: 'repair', dryRun: Boolean(options.dryRun), coordinate, version: record.version,
    targets: missing.map(t => ({ host: t.agent, path: t.installDir })) }
  if (!missing.length) return { ...plan, changed: false }
  const client = new SkillHubClient(catalog.site, catalog.credentialForSite(catalog.site))
  const resolved = await client.resolve(namespace, slug, record.version)
  if (resolved.version !== record.version || resolved.fingerprint !== record.fingerprint) {
    throw new CliError('Original Skill release no longer matches the installation', EXIT.validation)
  }
  if (options.dryRun) return { ...plan, changed: false }
  if (!options.yes) throw new CliError('Confirm restoration with --yes', EXIT.usage, plan)
  await installSkill({ registry: catalog.site, client, resolved, namespace, slug, force: false,
    targets: missing.map(t => ({ agent: t.agent, rootDir: t.rootDir, source: 'explicit', scope: 'project' })) })
  return { ...plan, changed: true }
}

export async function diagnose(site?: string) {
  const hosts = (await Promise.all(allProfiles.map(profile => profile.detectInstalled(process.cwd(), homedir())))).flat()
  const items = site ? await inventory(site) : []
  const issues = items.filter(item => !['configured', 'ok'].includes(item.status))
  return {
    ok: Boolean(site) && !issues.length, site: site ?? null, node: process.version, platform: process.platform, arch: process.arch,
    hosts, total: items.length, issues,
    ...(!site ? { next: 'Set skillRegistry to inspect managed resources' } : {})
  }
}

async function upgradeSkill(catalog: Catalog, coordinate: string, preview: boolean) {
  const tokenForRegistry = async (site: string) => catalog.credentialForSite(site)
  const plan = await planSkillUpgrades({
    coordinates: [coordinate.slice('skill:'.length)], registry: catalog.site, force: false, tokenForRegistry
  })
  const item = plan.items[0]
  if (!item || plan.blocked) throw new CliError(item?.reason ?? 'Skill upgrade blocked', EXIT.validation)
  if (!preview && plan.upgrades) {
    const execution = await executeSkillUpgradePlan(plan, { tokenForRegistry })
    if (execution.upgraded !== 1) throw new CliError(execution.items[0]?.reason ?? 'Skill upgrade failed', EXIT.generic)
  }
  return { coordinate, ok: true, currentVersion: item.currentVersion, version: item.remoteVersion,
    changed: !preview && Boolean(plan.upgrades), updateAvailable: Boolean(plan.upgrades) }
}

export async function updateAll(catalog: Catalog, preview: boolean) {
  const items = []
  const handledSkills = new Set<string>()
  for (const entry of await inventory(catalog.site)) {
    const { coordinate } = entry
    try {
      if ('active' in entry) {
        items.push({ ok: true, coordinate, version: entry.version, skipped: 'pinned program' })
        continue
      }
      const resource = parseResource(coordinate)
      if (resource.kind === 'skill') {
        if (handledSkills.has(coordinate)) continue
        handledSkills.add(coordinate)
        items.push(await upgradeSkill(catalog, coordinate, preview))
        continue
      }
      if (resource.kind === 'mcp' && 'host' in entry && 'path' in entry && entry.path !== targetFor(entry.host, resource.slug).path) {
        items.push({ ok: true, coordinate, skipped: 'different project', path: entry.path })
        continue
      }
      if (!['ok', 'configured', 'missing-env'].includes(entry.status)) {
        throw new CliError('Review local state before updating: ' + entry.status, EXIT.validation)
      }
      const options = { check: preview, yes: !preview, ...('host' in entry ? { agent: entry.host } : {}) }
      if (resource.kind === 'software') items.push(await manageSoftware(catalog, resource, 'update', options))
      else if (resource.kind === 'plugin') items.push(await managePlugin(catalog, resource, 'update', options))
      else items.push(await manageMcp(catalog, resource, 'update', options))
    } catch (error) {
      items.push({ coordinate, ...('host' in entry ? { host: entry.host } : {}), ok: false,
        message: error instanceof CliError ? error.message : 'Update failed', exitCode: error instanceof CliError ? error.exitCode : EXIT.generic })
    }
  }
  return { ok: items.every(item => item.ok), dryRun: preview, items }
}
