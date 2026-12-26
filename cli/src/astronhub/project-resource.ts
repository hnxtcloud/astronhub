import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { satisfies } from 'semver'
import { resolveInstallTargets } from '../agents/resolver'
import type { AgentCandidate } from '../agents/types'
import { installSkill } from '../services/install-service'
import { snapshotSkillDirectory } from '../services/skill-fingerprint'
import { parseResource, type Catalog } from './catalog'
import { invalid, pin, reference, type Requirement, type Pin } from './manifest'
import { manageProgram } from './toolchain'
import { managePlugin } from './plugin'
import { manageMcp } from './mcp'
import { targetFor } from './mcp-config'
import { manageSoftware } from './software'
import type { inventory } from './inventory'

type Installed = Awaited<ReturnType<typeof inventory>>[number]

async function skillTarget(entry: Requirement): Promise<AgentCandidate> {
  if (!entry.agent || ['generic', 'codex'].includes(entry.agent)) {
    return { agent: entry.agent ?? 'generic', scope: 'project', rootDir: join(process.cwd(), '.agents', 'skills'), source: 'explicit' }
  }
  const targets = await resolveInstallTargets({ agents: [entry.agent], scope: 'project', json: true, interactive: false, cwd: process.cwd() })
  if (targets.length !== 1) invalid('Select one project Skill directory')
  return targets[0]!
}

export async function projectStatus(entry: Requirement, expected: Pin, items: Installed[]) {
  const ref = reference(entry)
  const candidates = items.filter(item => item.coordinate === ref.coordinate)
  let local: Installed | undefined
  if (ref.kind === 'runtime' || ref.kind === 'tool') {
    local = candidates.find(item => item.version === expected.version)
  } else if (ref.kind === 'skill') {
    const path = join((await skillTarget(entry)).rootDir, ref.slug)
    local = candidates.find(item => 'path' in item && item.path === path)
    if (!local && await lstat(path).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT')) {
      return { status: 'unmanaged', path }
    }
  } else if (ref.kind === 'mcp') {
    const path = targetFor(entry.agent, ref.slug).path
    local = candidates.find(item => 'path' in item && item.path === path)
  } else if (ref.kind === 'plugin') {
    local = candidates.find(item => 'host' in item && item.host === entry.agent)
  } else local = candidates[0]
  if (!local) return { status: 'missing' }
  const integrity = 'sha256' in local ? local.sha256 : 'fingerprint' in local ? local.fingerprint : undefined
  const current = { currentVersion: local.version, currentIntegrity: integrity }
  if (local.status !== 'ok' && local.status !== 'configured') return { ...current, status: local.status }
  if (local.version !== expected.version) return { ...current, status: 'different-version' }
  if (integrity !== expected.integrity || (expected.packageId !== undefined &&
      (!('packageId' in local) || local.packageId !== expected.packageId))) return { ...current, status: 'different-content' }
  return { ...current, status: 'ready' }
}

export function checkPin(entry: Requirement, expected: Pin) {
  const ref = reference(entry)
  if (expected.id !== entry.id || expected.coordinate !== ref.coordinate || (ref.version && ref.version !== expected.version) ||
      (entry.packageId && entry.packageId !== expected.packageId) ||
      (entry.range && !satisfies(expected.version, entry.range))) invalid('Incompatible lock or version constraint: ' + entry.id)
}

export async function projectResource(source: Catalog, entry: Requirement, expected?: Pin,
  mode: boolean | 'export' = false, currentIntegrity?: string) {
  const catalog = source.forResource?.(entry.id) ?? source
  const apply = mode === true
  if (expected) checkPin(entry, expected)
  if (apply && !expected) invalid('Refusing to apply an unpinned resource')
  const ref = reference(entry)
  const { coordinate, kind } = ref
  const version = expected?.version ?? ref.version
  const packageId = expected?.packageId ?? entry.packageId
  const options = {
    dryRun: !apply, yes: apply,
    ...(expected ? { expectedIntegrity: expected.integrity } : {}),
    ...(entry.range ? { versionRange: entry.range } : {}),
    ...(entry.agent ? { agent: entry.agent } : {}),
    ...(packageId ? { packageId } : {})
  }
  const base = { id: entry.id, coordinate }
  let resolved: Pin
  if (kind === 'runtime' || kind === 'tool') {
    const result = await manageProgram(catalog, kind, 'install', ref.name + (version ? '@' + version : ''), {
      ...options, ...(entry.from ? { from: entry.from } : {}), ...(entry.bin ? { bin: entry.bin } : {})
    })
    if (!result || typeof result !== 'object' || !('sha256' in result)) invalid('Missing program plan')
    resolved = pin.parse({ ...base, version: result.version, integrity: result.sha256, packageId: result.packageId })
  } else {
    const resource = parseResource(coordinate + (version ? '@' + version : ''))
    if (kind === 'software') {
      const result = await manageSoftware(catalog, resource, 'install', { ...options, context: mode === 'export' ? 'export' : 'project' })
      if (!('sha256' in result)) invalid('Missing package plan')
      resolved = pin.parse({ ...base, version: result.version, integrity: result.sha256, packageId: result.packageId })
    } else if (kind === 'plugin') {
      const result = await managePlugin(catalog, resource, 'install', options)
      resolved = pin.parse({ ...base, version: result.version, integrity: result.sha256 })
    } else if (kind === 'mcp') {
      const result = await manageMcp(catalog, resource, 'install', {
        ...options, ...(entry.profile ? { profile: entry.profile } : {}), ...(entry.set ? { set: entry.set } : {}),
        ...(entry.bearerEnv ? { bearerEnv: entry.bearerEnv } : {})
      })
      // The exporting machine only packages templates. Credentials belong on the consuming host.
      if (!('fingerprint' in result) || (mode !== 'export' && result.missingEnv.length)) {
        invalid('Missing required MCP environment variables for ' + entry.id)
      }
      resolved = pin.parse({ ...base, version: result.version, integrity: result.fingerprint })
    } else {
      const target = await skillTarget(entry)
      const client = catalog.skillClient()
      const detail = await client.resolve(resource.namespace, resource.slug, version)
      resolved = pin.parse({ ...base, version: detail.version, integrity: detail.fingerprint })
      if (apply && expected) {
        if (detail.version !== expected.version || detail.fingerprint !== expected.integrity) invalid('Skill differs from lock')
        const path = join(target.rootDir, resource.slug)
        const snapshot = currentIntegrity ? await snapshotSkillDirectory(path) : undefined
        if (snapshot && snapshot.fingerprint !== currentIntegrity) invalid('Skill changed during planning')
        await installSkill({ registry: catalog.site, namespace: resource.namespace, slug: resource.slug, targets: [target],
          client, resolved: detail, force: Boolean(snapshot), requireExistingTargets: Boolean(snapshot),
          ...(snapshot ? { expectedTargetFiles: { [path]: snapshot.files } } : {}) })
      }
    }
  }
  checkPin(entry, resolved)
  if (expected && (expected.version !== resolved.version || expected.integrity !== resolved.integrity ||
      expected.packageId !== resolved.packageId)) invalid('Release differs from lock: ' + entry.id)
  return resolved
}
