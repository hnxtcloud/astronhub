import { lock } from 'proper-lockfile'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { digest, readOptional, writeAtomic } from './local-files'
import { inventory } from './inventory'
import type { Catalog } from './catalog'
import {
  invalid, lockSchema, manifestPath, parseManifest, platform, projectLockPath, reference, type Pin
} from './manifest'
import { checkPin, projectResource, projectStatus } from './project-resource'
import { bindProject } from './toolchain-store'
import { managedProject } from './environment'
import { reportDeployment } from './feedback'

type Action = 'plan' | 'setup' | 'sync' | 'doctor' | 'repair'
type ProjectOptions = { yes?: boolean; dryRun?: boolean; offline?: boolean; refresh?: boolean; expectedPlan?: string }
type ProjectManifest = ReturnType<typeof parseManifest>

export function verifiedPins(raw: string, manifest: ProjectManifest, site: string) {
  let value: unknown
  try { value = JSON.parse(raw) } catch { invalid('Cannot parse astronhub.lock') }
  const parsed = lockSchema.safeParse(value)
  if (!parsed.success) invalid('Invalid project lock format')
  const data = parsed.data
  if (data.site !== site || data.platform !== platform || data.manifestHash !== manifest.manifestHash ||
      data.resources.length !== manifest.ordered.length) {
    invalid('Project, platform or site differs from the lock. Review plan --refresh first')
  }
  manifest.ordered.forEach((entry, index) => checkPin(entry, data.resources[index]!))
  return data.resources
}

export async function projectCommand(catalog: Catalog, action: Action, options: ProjectOptions) {
  const preview = action === 'plan' || action === 'doctor' || Boolean(options.dryRun)
  const offline = Boolean(options.offline || action === 'doctor')
  if (options.refresh && (offline || !['plan', 'sync'].includes(action))) {
    throw new CliError('Only online plan and sync support --refresh', EXIT.usage)
  }
  if (!preview && !options.yes) throw new CliError('Preview with plan or --dry-run, then confirm with --yes', EXIT.usage)
  const path = manifestPath()
  const file = projectLockPath()
  const release = preview ? undefined : await lock(path, { realpath: false, lockfilePath: file + '.lck' })
  try {
    const source = await readOptional(path)
    if (source === undefined) throw new CliError('Run init --project to create astronhub.yaml', EXIT.usage)
    const declared = parseManifest(source)
    const original = await readOptional(file)
    const { manifest, policy, environment } = await managedProject(catalog, declared, original, offline, preview)
    const previous = original === undefined || options.refresh ? undefined : verifiedPins(original, manifest, catalog.site)
    if (action === 'repair' && !previous) invalid('Project repair needs a matching lock')
    const installed = await inventory(catalog.site)
    const resources: Pin[] = []
    const items = []
    for (const [index, entry] of manifest.ordered.entries()) {
      const locked = previous?.[index]
      const ref = reference(entry)
      const item = { id: entry.id, coordinate: ref.coordinate, needs: entry.needs, agent: entry.agent }
      try {
        const selected = offline ? locked : await projectResource(catalog, entry, locked)
        if (!selected) {
          items.push({ ...item, status: 'unresolved' })
          continue
        }
        resources.push(selected)
        const local = await projectStatus(entry, selected, installed)
        items.push({ ...item, ...selected, ...local })
      } catch (error) {
        items.push({ ...item, status: 'blocked', message: error instanceof CliError ? error.message : 'Resolution failed' })
      }
    }
    const complete = resources.length === manifest.ordered.length
    const selectionRequired = complete && await bindProject(catalog.site, resources, true)
    const missing = items.filter(item => item.status !== 'ready')
    const blocked = missing.some(item => offline || !['missing', 'uninstalled', 'different-version'].includes(item.status)
      || (action === 'repair' && item.status === 'different-version'))
    const ready = Boolean(previous) && !missing.length && !selectionRequired
    const ok = complete && !blocked && (!offline || Boolean(previous)) && (action !== 'doctor' || ready)
    const planId = digest(JSON.stringify([catalog.site, manifest.manifestHash, platform, original, items, selectionRequired]))
    if (options.expectedPlan && planId !== options.expectedPlan) invalid('Plan changed. Review a fresh project plan')
    const plan = { ok, action, dryRun: preview, offline, ready, platform, lock: file, planId, selectionRequired,
      ...(policy ? { policy } : {}), missing: missing.map(item => item.id), items }
    if (preview || !ok) return plan
    // Persist the exact approved releases before any installer runs. A retry
    // resumes from the same versions and re-checks each actual installation.
    if (await readOptional(path) !== source) invalid('Project manifest changed during planning')
    const content = JSON.stringify({ version: 1, site: catalog.site, platform,
      manifestHash: manifest.manifestHash, ...(environment ? { environment } : {}), resources }, null, 2) + '\n'
    if (content !== original) await writeAtomic(file, content, original)
    const applied: string[] = []
    const feedback = async (failed?: { id: string; reason: 'POLICY' | 'INSTALL' | 'VERIFY' }) =>
      manifest.organization
        ? { feedback: await reportDeployment(catalog, manifest.organization, action, manifest.ordered, resources, applied, failed) } : {}
    const revalidate = async () => {
      if (!manifest.organization) return
      const live = await managedProject(catalog, declared, undefined, false, false)
      if (live.manifest.manifestHash !== manifest.manifestHash) invalid('Environment policy changed. Review plan --refresh')
    }
    for (const [index, entry] of manifest.ordered.entries()) {
      const item = items[index]!
      if (item.status === 'ready') continue
      if (await readOptional(path) !== source || await readOptional(file) !== content) invalid('Project files changed during installation')
      let authorized = false
      try {
        await revalidate()
        authorized = true
        const baseline = item.status === 'different-version' && 'currentIntegrity' in item ? item.currentIntegrity : undefined
        await projectResource(catalog, entry, resources[index]!, true, baseline)
        applied.push(entry.id)
      } catch (error) {
        throw new CliError('Failed to apply ' + entry.id + '. ' + (error instanceof CliError ? error.message : 'Installation failed'),
          error instanceof CliError ? error.exitCode : EXIT.generic, { applied, failed: entry.id,
            ...await feedback({ id: entry.id, reason: authorized ? 'INSTALL' : 'POLICY' }),
            next: 'Review doctor --project and retry setup --yes' })
      }
    }
    const after = await inventory(catalog.site)
    const results = []
    for (const [index, entry] of manifest.ordered.entries()) {
      const resource = resources[index]!
      const local = await projectStatus(entry, resource, after)
      if (local.status !== 'ready') {
        throw new CliError('Verification failed: ' + entry.id + ' (' + local.status + ')', EXIT.validation,
          { applied, failed: entry.id, ...await feedback({ id: entry.id, reason: 'VERIFY' }) })
      }
      results.push({ ...resource, ...local })
    }
    if (await readOptional(path) !== source || await readOptional(file) !== content) invalid('Project files changed during verification')
    await revalidate()
    const selectionChanged = await bindProject(catalog.site, resources, false)
    return { ...plan, ready: true, selectionRequired: false, applied, missing: [], items: results,
      ...await feedback(), changed: applied.length > 0 || content !== original || selectionChanged }
  } finally { await release?.() }
}
