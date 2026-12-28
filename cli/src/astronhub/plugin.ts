import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { lock } from 'proper-lockfile'
import { z } from 'zod'
import { maxSatisfying } from 'semver'
import type { components } from '../../../web/src/api/generated/schema'
import { EXIT } from '../shared/constants'
import { CliError } from '../shared/errors'
import { parseResource, type Catalog, type Resource } from './catalog'
import { configPath } from './config'
import { hostStatus, pluginHost, pluginHostSchema, pluginRegistration, prepareMarket, registerPlugin, unregisterPlugin, type PluginHost } from './plugin-host'
import { bindResourcePlan, resourceRevision, stalePlan } from './resource-plan'
import { savePackage, unpackSoftware } from './software-archive'
import { fingerprint, hasDirectory } from './software-store'

type Schema = components['schemas']
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const identity = z.object({
  site: z.string(), coordinate: z.string(), host: pluginHostSchema,
  name: z.string().regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i),
  nativeVersion: z.string().min(1), version: z.string().min(1), sha256: digest
})
const receipt = identity.extend({ fingerprint: digest, installedAt: z.string() })
type Plugin = z.infer<typeof identity>

function invalid(message: string): never { throw new CliError(message, EXIT.validation) }
function hash(input: string) { return createHash('sha256').update(input).digest('hex') }
function root(site: string) { return resolve(dirname(configPath()), 'plugins', hash(site)) }
function slot(site: string, coordinate: string, host: PluginHost) {
  return join(root(site), hash(host + ':' + coordinate))
}
function hostPlugin(plugin: Plugin, directory: string) {
  return { ...plugin, market: 'astronhub-' + hash(plugin.site + ':' + plugin.coordinate).slice(0, 20), directory: join(directory, 'market') }
}

export async function pluginPlan(catalog: Catalog, resource: Resource, host: PluginHost, range?: string) {
  const base = `plugins/${resource.namespace}/${resource.slug}/versions`
  const project = await catalog.data<Schema['PublishedPluginView']>(base)
  const compatible = range ? maxSatisfying(project.versions.filter(r => r.runtimes.includes(host)).map(r => r.version), range) : undefined
  if (range && !compatible) invalid('No plugin release matches the requested range')
  const requested = resource.version ?? compatible
  const release = project.versions.find(r => requested ? r.version === requested : r.id === project.latestReleaseId)
  if (!release?.runtimes.includes(host)) invalid('No published distribution for this version and host')
  const version = release.version
  if (!/^[a-z0-9][a-z0-9._+-]*$/i.test(version)) invalid('Invalid plugin version')
  const path = base + '/' + encodeURIComponent(version)
  const detail = await catalog.data<Schema['PublishedPluginReleaseView']>(path)
  const dist = detail.distributions.find(d => d.runtimeKey === host)
  if (detail.id !== release.id || detail.projectId !== project.id || detail.version !== version || !dist ||
      dist.compatibilityEvidence === 'VALIDATION_FAILED' || dist.securityAssessment === 'SCAN_FAILED') {
    invalid('Plugin release or compatibility check failed')
  }
  const parsed = identity.safeParse({ site: catalog.site, coordinate: resource.coordinate, host, version, name: dist.nativeName,
    nativeVersion: dist.nativeVersion, sha256: dist.sha256 })
  if (!parsed.success || (host !== 'pi' && parsed.data.name.includes('/'))) invalid('Invalid plugin distribution')
  return { plugin: parsed.data, path, projectId: project.id, releaseId: release.id,
    securityAssessment: dist.securityAssessment ?? 'NOT_SCANNED',
    compatibility: dist.compatibilityEvidence ?? 'UNKNOWN' }
}

async function stagePlugin(catalog: Catalog, plan: Awaited<ReturnType<typeof pluginPlan>>, stage: string) {
  const { plugin, path } = plan
  const { host, sha256, name, version } = plugin
  const recipe = await catalog.data<Schema['PluginInstallView']>(path + '/install?runtime=' + host)
  if (recipe.runtime !== host || recipe.nativeName !== name || recipe.sha256 !== sha256 || recipe.version !== version) {
    invalid('The published plugin changed during installation')
  }
  const response = await catalog.request(path + '/download?runtime=' + host, 'GET', true)
  const archive = join(stage, 'archive')
  await savePackage(response, archive, { sha256 })
  const target = hostPlugin(plugin, stage)
  await mkdir(target.directory)
  await unpackSoftware(archive, join(target.directory, 'plugin'), host === 'pi' ? 'TAR_GZ' : 'ZIP')
  await rm(archive)
  await prepareMarket(target)
  await writeFile(join(stage, 'receipt.json'), JSON.stringify({
    ...plugin, installedAt: new Date().toISOString(), fingerprint: await fingerprint(target.directory)
  }), { flag: 'wx', mode: 0o600 })
}

async function loadPlugin(site: string, directory: string, tolerateOffline = false) {
  if (!await hasDirectory(directory)) return undefined
  const data = receipt.parse(JSON.parse(await readFile(join(directory, 'receipt.json'), 'utf8')))
  const ref = parseResource(data.coordinate)
  if (ref.kind !== 'plugin' || data.coordinate !== ref.coordinate || site !== data.site ||
      directory !== slot(site, data.coordinate, data.host)) invalid('Plugin receipt does not match the install location')
  const target = hostPlugin(data, directory)
  const altered = (await readdir(directory)).some(name => !['market', 'receipt.json'].includes(name)) ||
    await fingerprint(target.directory).catch(() => '') !== data.fingerprint
  const status = altered ? 'modified' : await hostStatus(target).catch(error => {
    if (!tolerateOffline) throw error
    return 'unverified'
  })
  return { ...target, ...data, status }
}

export async function listPlugins(site: string) {
  const base = root(site)
  if (!await hasDirectory(base)) return []
  const result = []
  for (const key of await readdir(base)) {
    if (!digest.safeParse(key).success) continue
    const item = await loadPlugin(site, join(base, key), true)
    if (item) result.push(item)
  }
  return result
}

type Options = {
  expectPlanSha256?: string
  agent?: string | string[]; dryRun?: boolean; yes?: boolean; check?: boolean; expectedIntegrity?: string; versionRange?: string
}
export async function managePlugin(catalog: Catalog, ref: Resource, operation: 'install' | 'update' | 'uninstall' | 'repair', options: Options) {
  const host = pluginHost(options.agent)
  const preview = Boolean(options.dryRun || options.check)
  if (operation === 'uninstall' && ref.version) throw new CliError('Remove by unversioned coordinate', EXIT.usage)
  const base = root(catalog.site)
  const directory = slot(catalog.site, ref.coordinate, host)
  if (!preview) await mkdir(base, { recursive: true })
  const unlock = preview ? undefined : await lock(base, { realpath: false, lockfilePath: join(base, '.lock') })
  try {
    const plan = operation === 'uninstall' || operation === 'repair' ? undefined : await pluginPlan(catalog, ref, host, options.versionRange)
    if (options.expectedIntegrity && options.expectedIntegrity !== plan?.plugin.sha256) invalid('Plugin differs from lock')
    const snapshot = async () => ({ previous: await loadPlugin(catalog.site, directory), registration: await pluginRegistration(host) })
    const current = await snapshot()
    const { previous } = current
    const path = join(directory, 'market')
    const scope = 'user'
    const binding = bindResourcePlan({ site: catalog.site, coordinate: ref.coordinate, host, path, scope }, current,
      { operation, plan }, options.expectPlanSha256)
    const checkBeforeWrite = async () => {
      if (resourceRevision(await snapshot()) !== binding.revision) stalePlan()
    }
    const updatedRevision = async () => resourceRevision(await snapshot())
    if (!previous && operation !== 'install') invalid('Plugin not installed for this host and site')
    const result = {
      ok: true, operation, coordinate: ref.coordinate, host, path, scope, ...binding, dryRun: preview, currentVersion: previous?.version ?? null,
      version: plan?.plugin.version ?? previous?.version, sha256: plan?.plugin.sha256 ?? previous?.sha256, name: plan?.plugin.name ?? previous?.name,
      securityAssessment: plan?.securityAssessment, compatibility: plan?.compatibility, requiresConfirmation: true
    }
    if (previous && ['modified', 'changed'].includes(previous.status)) invalid('Managed plugin files or host version changed')
    if (operation === 'repair' && previous) {
      const repair = { ...result, version: previous.version, sha256: previous.sha256, status: previous.status }
      if (previous.status === 'ok') return { ...repair, changed: false }
      if (!['missing', 'uninstalled'].includes(previous.status)) invalid('Check the plugin state in the host before proceeding')
      const { plugin } = await pluginPlan(catalog, { ...ref, version: previous.version }, host)
      if (plugin.sha256 !== previous.sha256 || plugin.nativeVersion !== previous.nativeVersion || plugin.name !== previous.name) {
        invalid('Published plugin no longer matches the installation')
      }
      if (preview) return { ...repair, changed: false }
      if (!options.yes) throw new CliError('Confirm plugin registration with --yes', EXIT.usage, repair)
      await checkBeforeWrite()
      await registerPlugin(previous)
      return { ...repair, changed: true, revision: await updatedRevision(), status: 'ok' }
    }
    if (previous && plan && previous.name !== plan.plugin.name) invalid('Plugin identity changed. Uninstall before migrating')
    if (previous?.status === 'ok' && previous.version === plan?.plugin.version && previous.sha256 === plan.plugin.sha256) {
      return { ...result, changed: false, updateAvailable: false }
    }
    if (preview) return { ...result, changed: false, updateAvailable: Boolean(previous && plan) }
    if (!options.yes) throw new CliError('Confirm plugin host changes with --yes', EXIT.usage, result)
    if (!plan && previous) {
      await unregisterPlugin(previous)
      await rm(directory, { recursive: true })
      return { ...result, changed: true, revision: await updatedRevision() }
    }
    if (!plan) invalid('Missing plugin installation plan')
    const stage = join(base, '.stage-' + randomUUID())
    const backup = join(base, '.backup-' + randomUUID())
    await mkdir(stage, { mode: 0o700 })
    try {
      await stagePlugin(catalog, plan, stage)
      await checkBeforeWrite()
      if (previous) {
        await unregisterPlugin(previous)
      }
      let moved = false
      let staged = false
      const target = hostPlugin(plan.plugin, directory)
      try {
        if (previous) { await rename(directory, backup); moved = true }
        await rename(stage, directory)
        staged = true
        await registerPlugin(target)
      } catch (error) {
        try {
          if (staged) {
            await unregisterPlugin(target)
            await rename(directory, stage)
          }
          if (moved) await rename(backup, directory)
          if (previous?.status === 'ok') await registerPlugin(previous)
        } catch {
          throw new CliError('Plugin host rollback incomplete. Inspect the managed directories', EXIT.filesystem,
            { directory, ...(moved ? { backup } : {}) })
        }
        throw error
      }
      if (moved) await rm(backup, { recursive: true })
      return { ...result, changed: true, revision: await updatedRevision(), status: 'ok', directory: target.directory }
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  } finally { await unlock?.() }
}
