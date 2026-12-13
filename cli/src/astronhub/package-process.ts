import spawn from 'cross-spawn'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { activePrograms } from './toolchain-store'
import { programEnvironment } from './toolchain-process'
import { registryUrl } from './config'

export type ExecutionOptions = { json?: boolean; quiet?: boolean; nonInteractive?: boolean }

export async function packageEnvironment(site?: string) {
  const programs = site ? await activePrograms(registryUrl(site).slice(0, -1)) : []
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(ASTRONHUB_.*(?:TOKEN|KEY)|SKILLHUB_TOKEN)$/i.test(key) || (programs.length && key.toUpperCase() === 'PATH')) delete env[key]
  }
  if (programs.length) Object.assign(env, programEnvironment(programs))
  return { env, programs }
}

export async function runManager(program: string, args: string[], options: ExecutionOptions, env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const forwardedSignals: Array<[NodeJS.Signals, () => void]> = []
  const headless = options.nonInteractive || options.json
  try {
    await new Promise<void>((resolveRun, reject) => {
      const child = spawn(program, args, {
        cwd, env: { ...env, ...(headless ? { CI: 'true' } : {}) }, windowsHide: true,
        stdio: [headless ? 'ignore' : 'inherit', options.quiet ? 'ignore' : options.json ? 'pipe' : 'inherit', 'inherit']
      })
      child.stdout?.pipe(process.stderr)
      for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        const handler = () => { child.kill(signal) }
        forwardedSignals.push([signal, handler])
        process.once(signal, handler)
      }
      child.once('error', () => reject(new CliError('Cannot start ' + program + '. Check PATH', EXIT.usage)))
      child.once('close', (code, signal) => code === 0
        ? resolveRun()
        : reject(new CliError(program + ' installation failed' + (signal ? ' (' + signal + ')' : ''),
          EXIT.generic, { packageManagerExitCode: code })))
    })
  } finally {
    for (const [signal, handler] of forwardedSignals) process.removeListener(signal, handler)
  }
}
