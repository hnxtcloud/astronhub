import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { lock } from 'proper-lockfile'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { readOptional, writeAtomic } from './local-files'

export const sourceKeys = ['npmRegistry', 'mavenRepository', 'pypiIndex', 'goProxy'] as const
export type SourceKey = typeof sourceKeys[number]
export type Sources = Record<SourceKey, string>
const serviceUrlKeys = ['skillRegistry', 'cliNpmRegistry', 'newApiUrl', 'weknoraUrl'] as const

export interface AstronConfig extends Partial<Sources> {
  skillRegistry?: string
  newApiUrl?: string
  weknoraUrl?: string
  cliNpmRegistry?: string
  packageManager?: 'npm' | 'pnpm'
}

declare const ASTRONHUB_DEFAULT_SKILL_REGISTRY: string
const bundledSkillRegistry = typeof ASTRONHUB_DEFAULT_SKILL_REGISTRY === 'undefined' ? '' : ASTRONHUB_DEFAULT_SKILL_REGISTRY
export const defaultSkillRegistry = bundledSkillRegistry || 'http://xthub.xt.com/'

export function resolveConfiguredSkillRegistry(config: AstronConfig, override?: string): string | undefined {
  return override || process.env.ASTRONHUB_SKILL_REGISTRY || config.skillRegistry || bundledSkillRegistry || undefined
}

export function resolveSkillRegistry(config: AstronConfig, override?: string): string {
  return resolveConfiguredSkillRegistry(config, override) ?? defaultSkillRegistry
}

export function configPath(): string {
  return join(process.env.ASTRONHUB_HOME || join(homedir(), '.astronhub'), 'config.json')
}

export function registryUrl(value: string): string {
  let url: URL
  try { url = new URL(value) } catch { throw new CliError('Registry must be an absolute HTTP(S) URL', EXIT.usage) }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
    throw new CliError('Registry must be an HTTP(S) URL without credentials, query or fragment', EXIT.usage)
  }
  return `${url.href.replace(/\/+$/, '')}/`
}

export function sourceUrl(key: SourceKey, value: string) {
  if (key === 'goProxy' && /[,|]/.test(value)) throw new CliError('Expected a single Go proxy URL', EXIT.usage)
  return registryUrl(value)
}

export async function readConfig(): Promise<AstronConfig> {
  let text: string
  try { text = await readFile(configPath(), 'utf8') } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new CliError('Cannot read xthub configuration', EXIT.filesystem)
  }
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error()
    const config = value as AstronConfig
    for (const key of sourceKeys) {
      if (config[key] !== undefined) config[key] = sourceUrl(key, config[key])
    }
    for (const key of serviceUrlKeys) {
      if (config[key] !== undefined) config[key] = registryUrl(config[key])
    }
    if (config.packageManager !== undefined && !['npm', 'pnpm'].includes(config.packageManager)) throw new Error()
    return config
  } catch { throw new CliError('Invalid xthub configuration; fix config.json', EXIT.usage) }
}

export async function setConfig(key: string, value: string): Promise<AstronConfig> {
  if (![...sourceKeys, ...serviceUrlKeys, 'packageManager'].includes(key)) {
    throw new CliError('Unknown configuration key', EXIT.usage)
  }
  if (key === 'packageManager' && value !== 'npm' && value !== 'pnpm') {
    throw new CliError('packageManager must be npm or pnpm', EXIT.usage)
  }
  const source = sourceKeys.find(candidate => candidate === key)
  const setting = source ? sourceUrl(source, value) : key === 'packageManager' ? value : registryUrl(value)
  return editConfig(config => {
    Object.assign(config, { [key]: setting })
    return true
  }).then(({ config }) => config)
}

export async function clearSource(key: SourceKey) {
  const { changed } = await editConfig(config => {
    if (config[key] === undefined) return false
    delete config[key]
    return true
  })
  return changed
}

async function editConfig(edit: (config: AstronConfig) => boolean) {
  const path = configPath()
  await mkdir(dirname(path), { recursive: true })
  const release = await lock(path, { realpath: false, retries: { retries: 5, minTimeout: 25 } })
  try {
    const raw = await readOptional(path)
    const config = await readConfig()
    const changed = edit(config)
    if (changed) await writeAtomic(path, JSON.stringify(config, null, 2) + '\n', raw)
    return { config, changed }
  } finally {
    await release()
  }
}
