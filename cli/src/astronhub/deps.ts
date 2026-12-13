import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { readConfig, resolveSkillRegistry } from './config'
import { nodeInstall } from './node-install'
import { managerSource, sourceFor } from './sources'
import { packageEnvironment, runManager, type ExecutionOptions } from './package-process'

type Options = ExecutionOptions & { registry?: string; dryRun?: boolean; ignoreScripts?: boolean }
const goals = new Set(['validate', 'compile', 'test', 'package', 'verify', 'install', 'dependency:go-offline', 'dependency:resolve'])
const pythonPackage = /^[a-z0-9][a-z0-9_.-]*(?:\[[a-z0-9_,.-]+\])?(?:(?:==|~=|>=|<=|!=|>|<)[a-z0-9][a-z0-9*_.+-]*)?$/i
const goModule = /^[a-z0-9][a-z0-9._+-]*(?:\/[a-z0-9_][a-z0-9._+-]*)*(?:@[a-z0-9][a-z0-9._+-]*)?$/i

export function mirrorSettings(url: string) {
  const value = url.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return '<settings><mirrors><mirror><id>astronhub</id><url>' + value + '</url><mirrorOf>*</mirrorOf></mirror></mirrors></settings>'
}

async function pythonPlan(manager: string, registry: string, packages: string[]) {
  if (!packages.length) {
    const requirements = await readFile('requirements.txt', 'utf8').catch(() => {
      throw new CliError('Specify Python packages or provide a requirements.txt file', EXIT.usage)
    })
    packages = requirements.split(/\r?\n/).map(line => line.replace(/\s*#.*$/, '').trim()).filter(Boolean)
  }
  if (!packages.length || packages.some(value => !pythonPackage.test(value))) {
    throw new CliError('Use Python package names with an optional version constraint and no index directives', EXIT.usage)
  }
  const directory = resolve('.venv')
  const existing = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  const python = join(directory, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  if (existing && (!existing.isDirectory() || !await lstat(join(directory, 'pyvenv.cfg')).then(s => s.isFile(), () => false) ||
      !await lstat(python).then(() => true, () => false))) {
    throw new CliError('Existing .venv is not a usable project environment', EXIT.validation)
  }
  const pip = manager === 'pip' || manager === 'pypi'
  const args = pip
    ? ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--index-url', registry, ...packages]
    : ['pip', 'install', '--no-config', '--no-python-downloads', '--python', python, '--default-index', registry, ...packages]
  return { program: pip ? python : 'uv', args, createVenv: !existing }
}

export async function installDependencies(manager: string, packages: string[], options: Options) {
  const key = sourceFor(manager)
  const registry = await managerSource(manager, options.registry)
  const site = resolveSkillRegistry(await readConfig(), options.registry)
  if (key === 'npmRegistry') {
    return nodeInstall(packages, { ...options, pm: manager, registry, ...(site ? { site } : {}) })
  }
  if (options.ignoreScripts) throw new CliError('--ignore-scripts requires npm or pnpm', EXIT.usage)
  let command: { program: string; args: string[]; createVenv?: boolean }
  if (key === 'mavenRepository') {
    if (packages.some(value => !goals.has(value))) throw new CliError('Use a Maven build phase or dependency:go-offline', EXIT.usage)
    command = { program: 'mvn', args: ['-B', '-s', '<temporary-settings>', ...(packages.length ? packages : ['dependency:go-offline'])] }
  } else if (key === 'goProxy') {
    if (packages.some(value => !goModule.test(value))) throw new CliError('Use Go module names with an optional @version', EXIT.usage)
    command = { program: 'go', args: packages.length ? ['get', ...packages] : ['mod', 'download'] }
  } else {
    command = await pythonPlan(manager, registry, packages)
  }
  const plan = { ok: true, pm: manager, registry, dryRun: Boolean(options.dryRun), cwd: process.cwd(), ...command }
  if (options.dryRun) return plan
  const { env, programs } = await packageEnvironment(site)
  if (key === 'pypiIndex') {
    for (const name of Object.keys(env)) {
      if (/^(PIP_|UV_|PYTHONHOME$|PYTHONPATH$|VIRTUAL_ENV$)/i.test(name)) delete env[name]
    }
    env.PIP_CONFIG_FILE = devNull
    if (command.createVenv) {
      const python = programs.find(p => p.kind === 'runtime' && p.name === 'python')
      await runManager(python?.executable ?? (process.platform === 'win32' ? 'python' : 'python3'), ['-m', 'venv', '.venv'], options, env)
    }
  }
  if (key === 'goProxy') Object.assign(env, { GOPROXY: registry, GONOPROXY: 'none', GOTOOLCHAIN: 'local' })
  if (key === 'mavenRepository') {
    const temp = await mkdtemp(join(tmpdir(), 'astronhub-maven-'))
    try {
      const path = join(temp, 'settings.xml')
      await writeFile(path, mirrorSettings(registry), { mode: 0o600, flag: 'wx' })
      await runManager(command.program, command.args.map(arg => arg === '<temporary-settings>' ? path : arg), options, env)
    } finally { await rm(temp, { recursive: true, force: true }) }
  } else await runManager(command.program, command.args, options, env)
  return plan
}
