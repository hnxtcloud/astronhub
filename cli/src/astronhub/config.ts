import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { readOptional, writeAtomic } from './local-files'

export const sourceKeys = ['npmRegistry', 'mavenRepository', 'pypiIndex', 'goProxy'] as const
export type SourceKey = typeof sourceKeys[number]
export type Sources = Record<SourceKey, string>

export interface AstronConfig extends Partial<Sources> {
  skillRegistry?: string
  newApiUrl?: string
  weknoraUrl?: string
  packageManager?: 'npm' | 'pnpm'
}

declare const ASTRONHUB_DEFAULT_SKILL_REGISTRY: string

export function resolveSkillRegistry(config: AstronConfig, override?: string): string | undefined {
  return override || process.env.ASTRONHUB_SKILL_REGISTRY || config.skillRegistry
    || (typeof ASTRONHUB_DEFAULT_SKILL_REGISTRY === 'undefined' ? undefined : ASTRONHUB_DEFAULT_SKILL_REGISTRY)
    || undefined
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
    throw new CliError('Cannot read AstronHub configuration', EXIT.filesystem)
  }
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error()
    const config = value as AstronConfig
    for (const key of sourceKeys) {
      if (config[key] !== undefined) config[key] = sourceUrl(key, config[key])
    }
    for (const key of ['skillRegistry', 'newApiUrl', 'weknoraUrl'] as const) {
      if (config[key] !== undefined) config[key] = registryUrl(config[key])
    }
    if (config.packageManager !== undefined && !['npm', 'pnpm'].includes(config.packageManager)) throw new Error()
    return config
  } catch { throw new CliError('Invalid AstronHub configuration; fix config.json', EXIT.usage) }
}

export async function setConfig(key: string, value: string): Promise<AstronConfig> {
  if (![...sourceKeys, 'skillRegistry', 'newApiUrl', 'weknoraUrl', 'packageManager'].includes(key)) {
    throw new CliError('Unknown configuration key', EXIT.usage)
  }
  if (key === 'packageManager' && value !== 'npm' && value !== 'pnpm') {
    throw new CliError('packageManager must be npm or pnpm', EXIT.usage)
  }
  const path = configPath()
  const raw = await readOptional(path)
  const config = { ...await readConfig(), [key]: key === 'packageManager' ? value :
    ['skillRegistry', 'newApiUrl', 'weknoraUrl'].includes(key) ? registryUrl(value) : sourceUrl(key as SourceKey, value) }
  await writeAtomic(path, JSON.stringify(config, null, 2) + '\n', raw)
  return config
}

export async function clearSource(key: SourceKey) {
  const path = configPath()
  const raw = await readOptional(path)
  const config = await readConfig()
  if (config[key] === undefined) return false
  delete config[key]
  await writeAtomic(path, JSON.stringify(config, null, 2) + '\n', raw)
  return true
}
