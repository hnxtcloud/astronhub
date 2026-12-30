#!/usr/bin/env node
import { cac } from 'cac'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { installCommand } from './commands/install'
import { searchCommand } from './commands/search'
import { listCommand } from './commands/list'
import { removeCommand } from './commands/remove'
import { upgradeCommand } from './commands/upgrade'
import { loginCommand } from './commands/login'
import { logoutCommand } from './commands/logout'
import { whoamiCommand } from './commands/whoami'
import { resolveInstallTargets } from './agents/resolver'
import { CliError } from './shared/errors'
import { EXIT } from './shared/constants'
import { renderError } from './shared/output'
import { configPath, defaultSkillRegistry, readConfig, registryUrl, resolveSkillRegistry, setConfig } from './astronhub/config'
import { fetchDependencySources } from './astronhub/dependency-sources'
import { nodeInstall, type NodeOptions } from './astronhub/node-install'
import { nodeManagement, type NodeManagementOptions } from './astronhub/node-management'
import { npmRegistryCommand } from './astronhub/npm-registry'
import { nvmCommand, type NvmOptions } from './astronhub/nvm'
import { initializeAgent } from './astronhub/agent-init'
import { Catalog, parseResource, type CatalogOptions } from './astronhub/catalog'
import { downloadSoftware, manageSoftware, type SoftwareOptions } from './astronhub/software'
import { managePlugin } from './astronhub/plugin'
import { manageMcp, type McpOptions } from './astronhub/mcp'
import { diagnose, inventory, repairSkill, updateAll } from './astronhub/inventory'
import { manageProgram, type ToolOptions } from './astronhub/toolchain'
import { installDependencies } from './astronhub/deps'
import { sourcesCommand } from './astronhub/sources'
import { dependencyCommand, type DependencyOptions } from './astronhub/dependency'
import { skillPlan } from './astronhub/skill-plan'
import { initProject } from './astronhub/manifest'
import { projectCommand } from './astronhub/project'
import { modelCommand } from './astronhub/model'
import { knowledgeCommand } from './astronhub/knowledge'
import { definitionCommand, type DefinitionOptions } from './astronhub/definitions'
import { serveInstallBridge } from './astronhub/mcp-bridge'
import { serveMcp } from './astronhub/mcp-server'
import { environmentCommand, type EnvironmentOptions } from './astronhub/environment'
import { offlineCommand, type OfflineOptions } from './astronhub/offline'
import { accessCommand, accessOptions, type AccessOptions } from './astronhub/access'
import { feedbackCommand } from './astronhub/feedback'
import { organizationCommand, type OrganizationOptions } from './astronhub/organization'
import { checkCliVersion } from './astronhub/version-check'
import { selfUpdate, type SelfUpdateOptions } from './astronhub/self-update'
import { hostsCommand } from './astronhub/hosts'
import { version as packageVersion } from '../astronhub/package.json'

declare const ASTRONHUB_VERSION: string
const version = typeof ASTRONHUB_VERSION === 'undefined' ? `${packageVersion}-dev` : ASTRONHUB_VERSION
const cli = cac('xthub')
cli.option('--non-interactive', 'Disable interactive prompts')
cli.option('-q, --quiet', 'Suppress successful output unless --json is requested')
const cliArgs = process.argv.slice(2, process.argv.includes('--') ? process.argv.indexOf('--') : undefined)
const json = cliArgs.includes('--json')
const quiet = cliArgs.includes('--quiet') || cliArgs.includes('-q')

async function run(action: () => Promise<unknown>, jsonOutput = false) {
  try {
    const result = await action()
    if (result === undefined || (quiet && !jsonOutput && !process.exitCode)) return
    if (typeof result === 'string') process.stdout.write(`${result}\n`)
    else process.stdout.write(`${jsonOutput ? JSON.stringify(result) : JSON.stringify(result, null, 2)}\n`)
  } catch (error) {
    const normalized = error instanceof CliError ? error : new CliError(error instanceof Error ? error.message : 'Unexpected failure', EXIT.generic)
    process.stderr.write(`${renderError(normalized, jsonOutput)}\n`)
    process.exitCode = normalized.exitCode
  }
}

cli.command('self-update', 'Verify and update the global npm installation of xthub-cli')
  .option('--check', 'Check for a newer version without installing')
  .option('--dry-run', 'Alias for --check')
  .option('--registry <url>', 'Use this xthub site for this update')
  .option('--json', 'Output JSON')
  .action((options: SelfUpdateOptions) => run(() => {
    if (cli.args.length) throw new CliError('Use xthub self-update or xthub self-update --check', EXIT.usage)
    return selfUpdate(version, options)
  }, options.json))

cli.command('nvm <action> [value]', 'List or switch Node.js versions, or configure the nvm-windows mirror')
  .example('  xthub nvm list\n  xthub nvm use 24 --dry-run\n  xthub nvm use 24.19.0 --yes\n  xthub nvm mirror https://mirror.example.org/nodejs/ --dry-run')
  .option('--expect-plan-sha256 <digest>', 'Require the previewed nvm switch')
  .option('--elevate', 'Request Windows UAC for the nvm switch only')
  .option('--dry-run', 'Preview the nvm switch without installing or changing versions')
  .option('-y, --yes', 'Confirm switching Node.js and installing from the nvm mirror if missing')
  .option('--json', 'Output JSON')
  .action((action: string, version: string | undefined, options: NvmOptions) => run(() => {
    if (cli.args.length > 2) throw new CliError('Specify only one Node.js version', EXIT.usage)
    return nvmCommand(action, version, options)
  }, options.json))

cli.command('hosts <action> [profile]', 'List, apply or remove hosts mappings')
  .option('--expect-file-sha256 <digest>', 'Require the original hosts file digest')
  .option('--expect-profile-sha256 <digest>', 'Require the previewed profile and origin')
  .option('--hosts-file <path>', 'Use this existing hosts file instead of the system file')
  .option('--registry <url>', 'Use this xthub site for the managed hosts profile')
  .option('--dry-run', 'Preview changes to the hosts file')
  .option('-y, --yes', 'Confirm changes to the hosts file')
  .option('--json', 'Output JSON')
  .action((action: string, profile: string | undefined, options: Parameters<typeof hostsCommand>[2]) => run(() => {
    if (cli.args.length > 2) throw new CliError('Specify at most one hosts profile', EXIT.usage)
    return hostsCommand(action, profile, options)
  }, options.json))

cli.command('dependency <action> [...input]', 'Search npm packages, list versions, plan or apply an exact project change')
  .option('--registry <url>', 'xthub site for dependency source discovery')
  .option('--source <key>', 'Dependency source key (npmRegistry)')
  .option('--page <n>', 'Zero-based search page')
  .option('--limit <n>', 'Results per page (1-100)')
  .option('--pm <manager>', 'npm or pnpm')
  .option('--workspace <dir>', 'Single relative workspace directory, or . for the root')
  .option('--operation <action>', 'add or update')
  .option('--save <kind>', 'prod or dev')
  .option('--scripts <policy>', 'deny (default) or allow (can execute arbitrary code)')
  .option('--version <version>', 'Exact package version')
  .option('--plan-id <id>', 'One-time plan identifier')
  .option('--expect <digest>', 'Expected sha256: digest from dependency plan')
  .option('-y, --yes', 'Confirm the exact dependency plan')
  .option('--json', 'Output JSON')
  .example('  xthub dependency search demo\n  xthub dependency versions @sample/demo\n  xthub dependency plan @sample/demo --version 1.2.0 --operation add --save prod --pm npm --workspace .\n  xthub dependency apply --plan-id <id> --expect <digest> --yes')
  .action((action: string, input: string[], options: DependencyOptions) =>
    run(() => dependencyCommand(action, input, options), options.json))

cli.command('search [...query]', 'Search the xthub catalog')
  .option('--type <kind>', 'skill, plugin, mcp, software or all')
  .option('--limit <n>', 'Page size (1-100)')
  .option('--page <n>', 'Page index (0-99)')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((query: string[], options: CatalogOptions & { type?: string; limit?: number; page?: number }) =>
    run(async () => (await Catalog.connect(options)).search(query.join(' '), options), options.json))

cli.command('match [...task]', 'Rank catalog resources for a task')
  .option('-a, --agent <host>', 'Prefer matching host targets')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((task: string[], options: CatalogOptions & { agent?: string }) =>
    run(async () => (await Catalog.connect(options)).match(task.join(' '), options.agent), options.json))

cli.command('info <coordinate>', 'Inspect a resource or a specific version')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((input: string, options: CatalogOptions) => run(async () => {
    const resource = parseResource(input)
    return (await Catalog.connect(options)).info(resource)
  }, options.json))

function nodeCommand(pattern: string, description: string, grouped = false) {
  const command = cli.command(pattern, description)
    .option('--pm <manager>', 'Package manager: npm or pnpm (auto-detected by default)')
    .option('--registry <url>', 'xthub URL for typed resources, private npm URL for Node packages')
    .option('-D, --dev', 'Save as a development dependency')
    .option('-E, --exact', 'Save exact versions')
    .option('--dry-run', 'Show plan without downloading packages or changing project files')
    .option('--ignore-scripts', 'Skip dependency lifecycle scripts')
    .option('--filter <selector>', 'pnpm workspace filter')
    .option('-w, --workspace-root', 'Install at pnpm workspace root')
    .option('--json', 'Machine-readable result on stdout; package-manager logs on stderr')
  if (grouped) {
    const node = pattern.startsWith('node ')
    command.option('-y, --yes', 'Confirm environment changes')
      .option('--expect-plan-sha256 <digest>', 'Require the previewed environment plan')
      .example(node
        ? '  xthub node doctor\n  xthub node setup 24 --dry-run\n  xthub node setup 24 --from software:nodejs --yes --elevate\n  xthub node use 24 --yes\n  xthub node repair --dry-run'
        : '  xthub npm doctor\n  xthub npm registry get\n  xthub npm registry sync --dry-run\n  xthub npm registry set https://npm.example.org/ --yes\n  xthub npm registry restore --yes')
    if (node) command
      .option('--from <coordinate>', 'Node software entry, e.g. software:nodejs')
      .option('--package-id <id>', 'Select a compatible Node package')
      .option('--portable', 'Use an isolated runtime without changing the system PATH')
      .option('--elevate', 'Request Windows UAC for MSI installation or nvm switching')
    command.action((action: string, packages: string[], options: NodeOptions & NodeManagementOptions) => run(async () => {
      if (action === 'add' || action === 'install') {
        if (options.from || options.packageId !== undefined || options.portable || options.elevate || options.yes || options.expectPlanSha256 !== undefined) {
          throw new CliError('Environment options do not apply to dependency installation', EXIT.usage)
        }
        return nodeInstall(packages, options)
      }
      if (options.dev || options.pm || options.exact || options.filter || options.workspaceRoot || options.ignoreScripts) {
        throw new CliError('Dependency options require add or install', EXIT.usage)
      }
      if (node) {
        if (packages.length > 1) throw new CliError('Specify only one Node.js version', EXIT.usage)
        return nodeManagement(action, packages[0], options)
      }
      return npmRegistryCommand(action, packages, options)
    }, options.json))
    return
  }
  command
    .option('-a, --agent <name>', 'Agent host')
    .option('-g, --global', 'Install for the current user')
    .option('-y, --yes', 'Confirm the installation plan or switch to an installed Node.js version with nvm')
    .option('--force', 'Replace a managed resource')
    .option('--package-id <id>', 'Select a specific compatible software package')
    .option('--expect-plan-sha256 <digest>', 'Require the previewed resource plan')
    .option('--elevate', 'Ask Windows for consent to install a verified MSI silently or switch nvm')
    .option('--interactive', 'Open the Windows MSI, NSIS or Inno Setup wizard instead of using --yes')
    .option('--download-only', 'Save the verified software package in the current directory without installing')
    .option('--installer <mode>', 'Windows EXE: portable, nsis or inno')
    .option('--product-key <key>', 'Windows EXE uninstall registry key name')
    .option('--profile <key>', 'MCP connection profile')
    .option('--set <binding>', 'Non-secret MCP NAME=value, repeatable')
    .option('--bearer-env <name>', 'HTTP MCP bearer token environment variable name')
    .action((packages: string[], options: ResourceOptions & { downloadOnly?: boolean }) => run(async () => {
      if (options.expectPlanSha256 !== undefined && !/^(software|tool|plugin|mcp|skill):/.test(packages[0] ?? '')) {
        throw new CliError('Expected one supported resource coordinate', EXIT.usage)
      }
      if (options.elevate !== undefined && (options.elevate !== true || options.downloadOnly || options.interactive ||
          options.nonInteractive || !packages[0]?.startsWith('software:') || (!options.dryRun && options.yes !== true))) {
        throw new CliError('--elevate requires a desktop software installation with --yes or --dry-run', EXIT.usage)
      }
      if ((options.interactive !== undefined && options.interactive !== true) ||
          (options.downloadOnly !== undefined && options.downloadOnly !== true)) {
        throw new CliError('Use --interactive or --download-only once without a value', EXIT.usage)
      }
      if ((options.installer || options.productKey || options.interactive || options.downloadOnly) && !packages[0]?.startsWith('software:')) {
        throw new CliError('Installer options require a software coordinate', EXIT.usage)
      }
      if (options.interactive && (options.yes || options.nonInteractive || options.downloadOnly)) {
        throw new CliError('--interactive cannot be combined with --yes, --non-interactive or --download-only', EXIT.usage)
      }
      if (options.downloadOnly && (options.yes || options.force || options.installer || options.productKey)) {
        throw new CliError('--download-only cannot be combined with --yes, --force, --installer or --product-key', EXIT.usage)
      }
      if ((options.profile || options.set || options.bearerEnv) && !packages[0]?.startsWith('mcp:')) {
        throw new CliError('Connection options require an MCP coordinate', EXIT.usage)
      }
      if (packages.some(value => /^(software|tool|skill|plugin|mcp):/.test(value))) {
        if (packages.length !== 1 || options.dev || options.exact || options.pm || options.ignoreScripts || options.workspaceRoot || options.filter) {
          throw new CliError('Install one catalog resource at a time without npm options', EXIT.usage)
        }
        const asTool = packages[0]!.startsWith('tool:')
        const resource = parseResource(packages[0]!.replace(/^tool:/, 'software:'))
        if (resource.kind === 'software') {
          if (options.agent || options.global) throw new CliError('--agent and --global do not apply to software', EXIT.usage)
          const catalog = await Catalog.connect(options)
          if (options.downloadOnly) return downloadSoftware(catalog, resource, options)
          return manageSoftware(catalog, resource, 'install', { ...options, asTool })
        }
        if (options.packageId !== undefined) throw new CliError('--package-id applies to software only', EXIT.usage)
        if (resource.kind === 'plugin' || resource.kind === 'mcp') {
          if (options.global || options.force) throw new CliError('Unsupported --global or --force for this host operation', EXIT.usage)
          const manage = resource.kind === 'mcp' ? manageMcp : managePlugin
          return manage(await Catalog.connect(options), resource, 'install', options)
        }
        if (resource.kind === 'skill') {
          return manageSkill('add', [resource.coordinate.slice(6) + (resource.version ? '@' + resource.version : '')], options)
        }
        throw new CliError('Unsupported installation type', EXIT.usage)
      }
      if (options.agent || options.global || options.force || options.packageId !== undefined) throw new CliError('Use a typed resource for catalog options', EXIT.usage)
      return nodeInstall(packages.map(value => value.replace(/^npm:/, '')), options)
    }, options.json))
}
nodeCommand('install [...packages]', 'Install a CLI on your PATH (tool:rtk), a catalog resource or Node dependencies')
nodeCommand('node <action> [...packages]', 'Node doctor, setup, use or repair [version]; add or install dependencies', true)
nodeCommand('npm <action> [...packages]', 'npm registry get, set <url>, sync or restore; doctor, add or install', true)

cli.command('org <action>', 'Organizations: list, create, member, roles, add, suspend, reactivate, grant or revoke-role')
  .option('--org <id>', 'Organization ID')
  .option('--user <id>', 'Target platform user ID')
  .option('--role <role>', 'Organization administration role')
  .option('--membership <id>', 'Membership ID to suspend or reactivate')
  .option('--binding <id>', 'Organization role binding ID to revoke')
  .option('--slug <slug>', 'New organization slug')
  .option('--name <name>', 'New organization display name')
  .option('--page <n>', 'Organization list page')
  .option('--limit <n>', 'Page size')
  .option('--dry-run', 'Preview changes')
  .option('-y, --yes', 'Confirm organization changes')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((action: string, options: OrganizationOptions) =>
    run(async () => organizationCommand(await Catalog.connect(options), action, accessOptions(options, cliArgs)), options.json))

cli.command('access <action> [target]', 'Request, list, check, inspect status, approve, reject, delegate or revoke access')
  .option('--org <id>', 'Organization ID')
  .option('--operation <operation>', 'Resource operation (install)')
  .option('--expires-at <time>', 'ISO expiration with timezone')
  .option('--reason <text>', 'Reason for the change')
  .option('--user <id>', 'Delegation beneficiary')
  .option('--scope <scope>', 'List mine, pending or all')
  .option('--page <n>', 'Page number')
  .option('--limit <n>', 'Page size')
  .option('--dry-run', 'Show access changes without submitting')
  .option('-y, --yes', 'Confirm the access change')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((action: string, target: string | undefined, options: AccessOptions) =>
    run(async () => accessCommand(await Catalog.connect(options), action, target, accessOptions(options, cliArgs)), options.json))

cli.command('feedback <action> <orgId>', 'Organization feedback: report, summary, impact or budget')
  .option('--coordinate <coordinate>', 'Inspect change impact for a resource')
  .option('--file <file>', 'Report or budget JSON')
  .option('-y, --yes', 'Confirm submission')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((action: string, orgId: string, options: CatalogOptions & Parameters<typeof feedbackCommand>[3]) =>
    run(async () => ({ ok: true, data: await feedbackCommand(await Catalog.connect(options), action, orgId, options) }), options.json))

cli.command('env <action>', 'Organization environments: list, resolve, profile, assignment, set or assign')
  .option('--org <id>', 'Organization ID')
  .option('--project-key <key>', 'Current organization project')
  .option('--layer <layer>', 'Enterprise, department, position, project or personal')
  .option('--key <key>', 'Profile key')
  .option('--user <id>', 'Member account ID for assignment')
  .option('--file <file>', 'Profile or assignment JSON including revision')
  .option('--page <n>', 'Organization list page')
  .option('--limit <n>', 'Page size')
  .option('-y, --yes', 'Confirm profile or assignment changes')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((action: string, options: EnvironmentOptions) =>
    run(async () => environmentCommand(await Catalog.connect(options), action, accessOptions(options, cliArgs)), options.json))

cli.command('offline <action> <directory>', 'Offline bundles: keygen, export, inspect, refill, review, install or verify')
  .option('--signing-key <path>', 'Private export or review signing key')
  .option('--trusted-source <path>', 'Trusted export public key')
  .option('--trusted-reviewer <path>', 'Trusted review public key')
  .option('--expected-digest <sha256>', 'Only refill, review or install this bundle digest')
  .option('--dry-run', 'Preview offline installation')
  .option('-y, --yes', 'Confirm refill, review or installation')
  .option('--registry <url>', 'Original xthub server')
  .option('--json', 'Output JSON')
  .action((action: string, directory: string, options: OfflineOptions & CatalogOptions) => run(async () => {
    const result = await offlineCommand(await Catalog.connect(options), action, directory, options)
    if (!result.ok) process.exitCode = EXIT.validation
    return result
  }, options.json))

cli.command('source <action> [manager] [url]', 'List, check, set or clear dependency sources')
  .option('--registry <url>', 'xthub server for list and check')
  .option('--json', 'Output JSON')
  .action((action: string, manager: string | undefined, url: string | undefined, options: CatalogOptions) => run(async () => {
    const result = await sourcesCommand(action, manager, url, options.registry)
    if (!result.ok) process.exitCode = EXIT.validation
    return result
  }, options.json))

cli.command('model <action> [id]', 'New API models: list, info, use, current, configure, check or quota')
  .option('-a, --agent <name>', 'Configure a codex or generic model provider')
  .option('--probe', 'Send one Responses API request with model check (can consume quota)')
  .option('--dry-run', 'Preview selection, configuration or probe')
  .option('-y, --yes', 'Confirm writing a host profile or running a live probe')
  .option('--json', 'Output JSON')
  .action((action: string, id: string | undefined, options: Parameters<typeof modelCommand>[2] & { json?: boolean }) =>
    run(() => modelCommand(action, id, options), options.json))

for (const kind of ['agent', 'workflow', 'service'] as const) {
  const command = cli.command(`${kind} <action> [value]`, 'List, search, inspect, import, publish or add a definition')
    .option('--registry <url>', 'xthub server')
    .option('--namespace <slug>', 'Publication namespace')
    .option('--visibility <scope>', 'namespace-only, private or public')
    .option('--local', 'Use an exact installed or locally imported version')
    .option('--dry-run', 'Preview without executing or publishing')
    .option('-y, --yes', 'Authorize publication or execution')
    .option('--json', 'Output JSON')
  if (kind !== 'service') command.option('--input <text>', 'Input for run (may consume model quota)')
  command.action((action: string, value: string | undefined, options: DefinitionOptions & CatalogOptions) =>
    run(async () => definitionCommand(await Catalog.connect(options), kind, action, value, options), options.json))
}

cli.command('kb <action> [...values]', 'WeKnora knowledge bases: list, info, connect, current or search')
  .option('--kb <id>', 'Explicit knowledge base for this search')
  .option('--limit <n>', 'Maximum passages to return (1-100)')
  .option('--dry-run', 'Preview connection or search')
  .option('--json', 'Output JSON')
  .action((action: string, values: string[], options: Parameters<typeof knowledgeCommand>[2] & { json?: boolean }) =>
    run(() => knowledgeCommand(action, values, options), options.json))

cli.command('deps <manager> [...packages]', 'Run npm, pnpm, pip, uv, Maven or Go with the configured source')
  .option('--registry <url>', 'xthub server')
  .option('--dry-run', 'Preview without running the package manager')
  .option('--ignore-scripts', 'Disable npm or pnpm lifecycle scripts')
  .option('--json', 'Output JSON')
  .action((manager: string, packages: string[], options: NodeOptions) =>
    run(() => installDependencies(manager, packages, options), options.json))

type ResourceOptions = NodeOptions & SkillOptions & SoftwareOptions & McpOptions

for (const kind of ['runtime', 'tool'] as const) {
  cli.command(`${kind} <action> [program]`, 'search, install, list, use, unuse, which, env, exec or remove a managed program')
    .option('--registry <url>', 'xthub server')
    .option('--from <coordinate>', 'Source software:slug in the catalog')
    .option('--package-id <id>', 'Specific compatible software package')
    .option('--expect-plan-sha256 <digest>', 'Require the previewed program plan')
    .option('--bin <path>', 'Relative path to the executable in the package')
    .option('--dry-run', 'Preview without changing files or executing the program')
    .option('-y, --yes', 'Confirm installation or removal')
    .option('--json', 'Output JSON')
    .action((action: string, spec: string | undefined, options: ToolOptions) =>
      run(async () => manageProgram(await Catalog.connect(options), kind, action, spec, options), options.json))
}

for (const kind of ['plugin', 'mcp'] as const) {
  const cmd = cli.command(kind === 'plugin' ? 'plugin <action> <coordinate>' : 'mcp <action> [coordinate]', kind === 'plugin'
    ? 'Manage plugins on codex, claude-code or pi' : 'Configure MCP, enable one web install with mcp bridge or serve tools with mcp serve')
    .option('-a, --agent <host>', 'Select the host')
    .option('--registry <url>', 'xthub server')
    .option('--check', 'Check availability only')
    .option('--dry-run', 'Show the plan without changing the host')
    .option('--expect-plan-sha256 <digest>', 'Require the previewed host plan')
    .option('-y, --yes', 'Confirm host changes')
    .option('--json', 'Output JSON')
  if (kind === 'mcp') cmd.option('--profile <key>', 'MCP connection profile')
    .option('--allow-apply', 'Enable the reviewed project setup tool for this server session')
    .option('--allow-request', 'Enable access requests for this server session')
    .option('--set <binding>', 'Non-secret NAME=value, repeatable')
    .option('--bearer-env <name>', 'Bearer token environment variable name')
  cmd.action((action: string, coordinate: string | undefined, options: ResourceOptions & { allowApply?: boolean; allowRequest?: boolean }) => run(async () => {
    if (kind === 'mcp' && action === 'bridge') {
      if (options.dryRun || options.check || options.allowApply || options.allowRequest || options.set || options.profile ||
          options.bearerEnv || options.expectPlanSha256 || (!options.yes && (coordinate || options.agent))) {
        throw new CliError('Use xthub mcp bridge [--registry <url>]', EXIT.usage)
      }
      if (options.yes) {
        const pinned = parseResource('mcp:' + coordinate)
        if (!pinned.version || !/^[1-9][0-9]*$/.test(pinned.version) ||
            typeof options.agent !== 'string' || !['codex', 'claude-code', 'generic'].includes(options.agent)) {
          throw new CliError('Specify @namespace/slug@revision and --agent with --yes', EXIT.usage)
        }
        return serveInstallBridge(await Catalog.connect(options), { coordinate: pinned.coordinate + '@' + pinned.version, agent: options.agent })
      }
      return serveInstallBridge(await Catalog.connect(options))
    }
    if (kind === 'mcp' && action === 'serve') {
      if (coordinate || options.agent || options.yes || options.dryRun || options.check || options.set || options.profile || options.bearerEnv || options.expectPlanSha256 !== undefined) {
        throw new CliError('Use mcp serve [--registry <url>] [--allow-apply] [--allow-request]', EXIT.usage)
      }
      return serveMcp(options, version)
    }
    if (!coordinate || options.allowApply || options.allowRequest) throw new CliError('Specify a coordinate for this host operation', EXIT.usage)
    const operation = action === 'add' ? 'install' : action === 'remove' ? 'uninstall' : action
    if (operation !== 'install' && operation !== 'uninstall' && operation !== 'update') {
      throw new CliError(`Expected ${kind} add, update or remove`, EXIT.usage)
    }
    const manage = kind === 'mcp' ? manageMcp : managePlugin
    return manage(await Catalog.connect(options), parseResource(kind + ':' + coordinate), operation, options)
  }, options.json))
}

cli.command('list', 'Show installed resources for this xthub site')
  .option('--registry <url>', 'xthub server')
  .option('--json', 'Output JSON')
  .action((options: CatalogOptions) => run(async () => {
    const catalog = await Catalog.connect(options)
    return { ok: true, items: await inventory(catalog.site) }
  }, options.json))

cli.command('doctor', 'Inspect local resource health and detected Agent directories')
  .option('--registry <url>', 'xthub server')
  .option('--project', 'Check this project against its lock without contacting the registry')
  .option('--json', 'Output JSON')
  .action((options: CatalogOptions & { project?: boolean }) => run(async () => {
    if (options.project) return projectOperation('doctor', options)
    const site = resolveSkillRegistry(await readConfig(), options.registry)
    const report = await diagnose(site ? (await Catalog.connect(options)).site : undefined)
    if (!report.ok) process.exitCode = EXIT.validation
    return report
  }, options.json))

type ProjectOptions = CatalogOptions & { dryRun?: boolean; yes?: boolean; offline?: boolean; refresh?: boolean }
async function projectOperation(action: Parameters<typeof projectCommand>[1], options: ProjectOptions) {
  const result = await projectCommand(await Catalog.connect(options), action, options)
  if (!result.ok) process.exitCode = EXIT.validation
  return result
}

for (const action of ['plan', 'setup', 'sync'] as const) {
  const command = cli.command(action, 'Resolve or apply astronhub.yaml in dependency order')
    .option('--registry <url>', 'xthub server')
    .option('--offline', 'Check locally installed resources using astronhub.lock')
    .option('--dry-run', 'Preview changes')
    .option('--json', 'Output JSON')
  if (action !== 'plan') command.option('-y, --yes', 'Confirm the project plan')
  if (action !== 'setup') command.option('--refresh', 'Resolve fresh pins for the current manifest')
  command.action((options: ProjectOptions) => run(() => projectOperation(action, options), options.json))
}

for (const action of ['uninstall', 'update', 'repair'] as const) {
  const cmd = cli.command(action === 'uninstall' ? 'uninstall <coordinate>' : `${action} [coordinate]`, `${action} a managed resource`)
    .option('--registry <url>', 'xthub server')
    .option('-a, --agent <name>', 'Agent host')
    .option('--force', 'Allow replacing modified managed files')
    .option('--dry-run', 'Show the plan without changing files')
    .option('--expect-plan-sha256 <digest>', 'Require the previewed resource plan')
    .option('-y, --yes', 'Confirm native package operations')
    .option('--json', 'Output JSON')
  if (action === 'update') cmd.option('--check', 'Check without installing').option('--package-id <id>', 'Select a software package')
  if (action === 'repair') cmd.option('--project', 'Restore missing project resources from astronhub.lock')
  cmd.action((input: string | undefined, options: ResourceOptions & { project?: boolean }) => run(async () => {
    if (options.expectPlanSha256 !== undefined && (!input || options.project || cli.args.length !== 1)) {
      throw new CliError('Expected one supported resource coordinate', EXIT.usage)
    }
    if (action === 'repair' && options.project) {
      if (input || options.force || options.agent) throw new CliError('Project repair does not take a coordinate, --force or --agent', EXIT.usage)
      return projectOperation(action, options)
    }
    if (!input) {
      if (action !== 'update' || options.agent || options.packageId !== undefined || options.force) {
        throw new CliError('Specify a resource coordinate for this operation', EXIT.usage)
      }
      const preview = Boolean(options.check || options.dryRun)
      if (!preview && !options.yes) throw new CliError('Preview with update --check or confirm batch updates with --yes', EXIT.usage)
      const result = await updateAll(await Catalog.connect(options), preview)
      if (!result.ok) process.exitCode = EXIT.generic
      return result
    }
    const asTool = input.startsWith('tool:')
    const resource = parseResource(input.replace(/^tool:/, 'software:'))
    if (resource.kind === 'software') {
      if (options.agent) throw new CliError('--agent does not apply to software', EXIT.usage)
      return manageSoftware(await Catalog.connect(options), resource, action, { ...options, asTool })
    }
    if (action === 'repair' && (options.force || resource.version)) {
      throw new CliError('Repair by unversioned coordinate without --force', EXIT.usage)
    }
    if ((resource.kind === 'plugin' || resource.kind === 'mcp') && options.packageId === undefined) {
      if (options.force) throw new CliError('Host operations do not support --force', EXIT.usage)
      const manage = resource.kind === 'mcp' ? manageMcp : managePlugin
      return manage(await Catalog.connect(options), resource, action, options)
    }
    if (resource.kind === 'skill' && !resource.version && options.packageId === undefined) {
      if (options.dryRun || options.expectPlanSha256 !== undefined) {
        const plan = await skillPlan(await Catalog.connect(options), resource, action, options)
        if (plan) return plan
      }
      if (action === 'repair') return repairSkill(await Catalog.connect(options), resource, options)
      return manageSkill(action === 'update' ? action : 'remove', [resource.coordinate.slice(6)], options)
    }
    throw new CliError('Unsupported resource or options for this operation', EXIT.usage)
  }, options.json))
}

interface SkillOptions {
  expectPlanSha256?: string
  dryRun?: boolean
  agent?: string | string[]
  global?: boolean
  dir?: string
  force?: boolean
  registry?: string
  token?: string
  skillVersion?: string
  check?: boolean
  json?: boolean
  nonInteractive?: boolean
  yes?: boolean
  limit?: number
}

cli.command('skill <action> [...values]', 'Manage Skills: add, find, list, remove, update')
  .option('-a, --agent <name>', 'Agent profile; repeat to select multiple')
  .option('-g, --global', 'Install into the user directory (default: current project)')
  .option('--dir <path>', 'Explicit Skill install directory; exclusive with --agent and --global')
  .option('--registry <url>', 'SkillHub server override (separate from npm registry)')
  .option('--token <token>', 'SkillHub API token; prefer ASTRONHUB_TOKEN')
  .option('--skill-version <version>', 'Skill version (or use coordinate@version)')
  .option('--force', 'Replace a managed Skill from the same source')
  .option('--check', 'Preview Skill updates')
  .option('--dry-run', 'Preview a Skill operation')
  .option('--limit <n>', 'Search result limit', { default: 20 })
  .option('-y, --yes', 'Use the specified targets without prompting')
  .option('--json', 'Output JSON')
  .action((action: string, values: string[], options: SkillOptions) => run(() => manageSkill(action, values, options), options.json))

async function manageSkill(action: string, values: string[], options: SkillOptions) {
  if (!['add', 'find', 'list', 'remove', 'update'].includes(action)) throw new CliError('Skill action must be add, find, list, remove or update', EXIT.usage)
  const config = await readConfig()
  const registry = resolveSkillRegistry(config, options.registry)
  const agents = options.agent === undefined ? undefined : Array.isArray(options.agent) ? options.agent : [options.agent]
  const common = { registry, ...(options.token || process.env.ASTRONHUB_TOKEN ? { token: options.token || process.env.ASTRONHUB_TOKEN! } : {}), ...(options.json ? { json: true } : {}) }
  if (options.dir && (agents?.length || options.global)) throw new CliError('--dir is exclusive with --agent and --global', EXIT.usage)
  if (action === 'find') return searchCommand(values.join(' '), { ...common, limit: options.limit ?? 20 })
  if (action === 'list') {
    if (values.length) throw new CliError('skill list takes no coordinates', EXIT.usage)
    return listCommand({ ...common, ...(agents ? { agent: agents } : {}), ...(options.dir ? { dir: options.dir } : {}) })
  }
  if (!values.length || ((action === 'add' || action === 'remove') && values.length !== 1)) {
    throw new CliError(`skill ${action} requires ${action === 'update' ? 'explicit coordinates' : 'one coordinate'}`, EXIT.usage)
  }
  if (action === 'remove') {
    if (options.dir || options.global) throw new CliError('skill remove supports --agent; --dir and -g are not supported', EXIT.usage)
    return removeCommand(values[0]!, { ...common, ...(agents ? { agent: agents } : {}),
      dryRun: Boolean(options.dryRun), protectChanges: !options.force })
  }
  if (action === 'update') return upgradeCommand(values, {
    ...common, ...(agents ? { agent: agents } : {}), ...(options.dir ? { dir: options.dir } : {}),
    ...(options.force ? { force: true } : {}), ...(options.check || options.dryRun ? { check: true } : {})
  })
  if (options.check) throw new CliError('--check is only supported for skill update', EXIT.usage)
  let coordinate = values[0]!
  const separator = coordinate.lastIndexOf('@')
  if (separator > 0) {
    if (options.skillVersion) throw new CliError('Use either coordinate@version or --skill-version', EXIT.usage)
    options.skillVersion = coordinate.slice(separator + 1)
    coordinate = coordinate.slice(0, separator)
    if (!options.skillVersion) throw new CliError('Skill version cannot be empty', EXIT.usage)
  }
  // Generic and Codex use the shared Agent Skills directory for this new CLI.
  const shared = !agents?.length || (agents.length === 1 && agents[0] === 'generic')
  const sharedRoot = join(options.global ? homedir() : process.cwd(), '.agents', 'skills')
  const dir = options.dir
  const resolveTargets: typeof resolveInstallTargets = async targetOptions => {
    if (shared && !dir) return [{ agent: 'generic', rootDir: sharedRoot, scope: options.global ? 'user' : 'project', source: 'explicit' }]
    const targets = await resolveInstallTargets(targetOptions)
    return targets.map(target => target.agent === 'codex' ? { ...target, rootDir: sharedRoot } : target)
  }
  if (options.dryRun || options.expectPlanSha256 !== undefined) {
    const targets = await resolveTargets({ cwd: process.cwd(), agents, dir, json: true, interactive: false,
      scope: dir ? undefined : options.global ? 'user' : 'project' })
    const resource = parseResource('skill:' + coordinate + (options.skillVersion ? '@' + options.skillVersion : ''))
    const catalog = await Catalog.connect(options)
    const plan = !dir && await skillPlan(catalog, resource, 'install', options, targets)
    if (plan) return plan
    return { ...await catalog.info(resource), dryRun: true, operation: 'install',
      targets: targets.map(t => ({ host: t.agent, path: join(t.rootDir, resource.slug), scope: t.scope })) }
  }
  return installCommand(coordinate, {
    ...common, ...(options.skillVersion ? { version: String(options.skillVersion) } : {}),
    ...(options.force ? { force: true } : {}),
    ...(dir ? { dir } : { ...(agents ? { agent: agents } : {}), scope: options.global ? 'user' : 'project' })
  }, {
    ...(options.nonInteractive || options.yes || options.json ? { isTTY: () => false } : {}),
    resolveInstallTargets: resolveTargets
  })
}

cli.command('config [action] [key] [value]', 'Show the active site and local settings, set a key, or fetch dependency sources')
  .option('--registry <url>', 'xthub site URL to fetch from and save for future commands')
  .option('--json', 'Output JSON')
  .example('xthub config show')
  .example('xthub config fetch')
  .example('xthub config set skillRegistry <site URL>')
  .example('xthub config set packageManager pnpm')
  .action((action: string | undefined, key: string | undefined, value: string | undefined, options: { registry?: string; json?: boolean }) => run(async () => {
    if (action === 'fetch') {
      if (key || value) throw new CliError('Usage: xthub config fetch [--registry <site URL>]', EXIT.usage)
      const site = resolveSkillRegistry(await readConfig(), options.registry)
      const dependencySources = await fetchDependencySources(site)
      if (options.registry) await setConfig('skillRegistry', options.registry)
      return { ok: true, skillRegistry: site, ...dependencySources }
    }
    if (options.registry) throw new CliError('--registry is only supported with config fetch', EXIT.usage)
    if (!action || action === 'show') {
      const config = await readConfig()
      return { ok: true, path: configPath(), defaultSkillRegistry, skillRegistry: registryUrl(resolveSkillRegistry(config)), config }
    }
    if (action !== 'set' || !key || !value) throw new CliError('Usage: xthub config set <key> <value>', EXIT.usage)
    return { ok: true, path: configPath(), config: await setConfig(key, value) }
  }, options.json))

for (const action of ['login', 'logout', 'whoami'] as const) {
  cli.command(action, `${action} for the SkillHub server`)
    .option('--registry <url>', 'SkillHub server override')
    .option('--token <token>', 'SkillHub API token')
    .option('--no-open', 'Do not open a browser')
    .option('--json', 'Output JSON')
    .action((options: { registry?: string; token?: string; open?: boolean; json?: boolean; nonInteractive?: boolean }) => run(async () => {
      const config = await readConfig()
      const registry = resolveSkillRegistry(config, options.registry)
      const token = options.token || process.env.ASTRONHUB_TOKEN
      if (action === 'login' && options.nonInteractive && !token) throw new CliError('Non-interactive login requires ASTRONHUB_TOKEN or --token', EXIT.usage)
      const common = { registry, ...(token ? { token } : {}), ...(options.json ? { json: true } : {}) }
      return action === 'login' ? loginCommand({ ...common, noOpen: options.open === false })
        : action === 'logout' ? logoutCommand(common) : whoamiCommand(common)
    }, options.json))
}

cli.command('init', 'Install the CLI usage Skill and add a pointer to project instructions')
  .option('--project', 'Create an astronhub.yaml project manifest only')
  .option('--org <id>', 'Bind a new project to this organization')
  .option('--project-key <key>', 'Select an assigned organization project')
  .option('-a, --agent <name>', 'codex, claude-code or generic', { default: 'generic' })
  .option('--json', 'Output JSON')
  .action((options: { agent: string; json?: boolean; project?: boolean; org?: string; projectKey?: string }) =>
    run(() => {
      const { org, projectKey } = accessOptions(options, cliArgs)
      if (options.project) return initProject(org, projectKey)
      if (options.org || options.projectKey) throw new CliError('Use init --project for managed environments', EXIT.usage)
      return initializeAgent(options.agent)
    }, options.json))

cli.help()
const args = process.argv.slice(2)
let versionCheck: ReturnType<typeof checkCliVersion> | undefined
let checkForUpdates = !quiet
if (args.length === 1 && ['--version', '-v'].includes(args[0]!)) process.stdout.write(`${version}\n`)
else {
  try {
    // Match cac's camelCase boolean names so flags before a coordinate/version don't consume it.
    const argv = process.argv.map((arg, i) => {
      if (i < 2 || i >= cliArgs.length + 2) return arg
      if (arg === '--download-only' && cliArgs.includes('install')) return '--downloadOnly'
      if (arg === '--dry-run' && cliArgs.some(value => ['nvm', 'node', 'npm', 'install'].includes(value))) return '--dryRun'
      return arg
    })
    const parsed = cli.parse(argv, { run: false })
    if (!cli.matchedCommand && parsed.args.length) throw new CliError(`Unknown command: ${parsed.args.join(' ')}`, EXIT.usage)
    const command = cli.matchedCommandName
    const firstArgument = parsed.args[0] ?? ''
    const configAction = command === 'config' ? firstArgument : undefined
    // Local operations and MCP's stdio server must not start a background request.
    const usesInstalledProgram = (command === 'tool' || command === 'runtime') &&
      !['search', 'install'].includes(firstArgument)
    const localOnly = parsed.options.offline || (command === 'doctor' && parsed.options.project)
      || command === 'hosts' || command === 'nvm' || command === 'dependency'
      || ((command === 'node' || command === 'npm') && !['add', 'install'].includes(firstArgument))
      || (command === 'offline' && !['export', 'refill'].includes(firstArgument))
      || (command === 'mcp' && ['serve', 'bridge'].includes(firstArgument))
      || usesInstalledProgram
    checkForUpdates &&= !localOnly && command !== 'self-update'
    const installsNodeDependencies = command === 'node' || command === 'npm' ||
      (command === 'install' && !/^(software|tool|skill|plugin|mcp):/.test(firstArgument))
    const usesSiteOverride = !installsNodeDependencies && (command !== 'config' || configAction === 'fetch')
    const siteOverride = usesSiteOverride && typeof parsed.options.registry === 'string' ? parsed.options.registry : undefined
    // Config writes should check the source that was just saved.
    if (checkForUpdates && configAction !== 'set') versionCheck = checkCliVersion(version, siteOverride)
    if (!args.length) cli.outputHelp()
    else await cli.runMatchedCommand()
  } catch (error) {
    const failure = cli.matchedCommandName === 'dependency'
      ? new CliError('Invalid dependency command', EXIT.usage,
        { code: 'INVALID_ARGUMENT', retryable: false, changed: false, files: [] })
      : error instanceof CliError ? error : new CliError(error instanceof Error ? error.message : 'Invalid command', EXIT.usage)
    process.stderr.write(`${renderError(failure, json)}\n`)
    process.exitCode = failure.exitCode
  }
}
const updateNotice = checkForUpdates ? await (versionCheck ?? checkCliVersion(version)) : undefined
if (updateNotice && (!json || !process.exitCode)) process.stderr.write(`${updateNotice}\n`)
