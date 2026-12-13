import { spawn } from 'node:child_process'
import { dirname, delimiter } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'

export type Program = { kind: 'runtime' | 'tool'; name: string; version: string; executable: string }

export function programEnvironment(programs: Program[]) {
  const entries = [...new Set(programs.map(p => dirname(p.executable)))]
  const java = programs.find(p => p.kind === 'runtime' && p.name === 'java')
  return {
    PATH: [...entries, ...(process.env.PATH ? [process.env.PATH] : [])].join(delimiter),
    ...(programs.some(p => p.kind === 'runtime' && p.name === 'python') ? { PYTHONDONTWRITEBYTECODE: '1' } : {}),
    ...(java ? { JAVA_HOME: dirname(dirname(java.executable)) } : {})
  }
}

export async function runProgram(program: Program, args: string[], programs: Program[], verify = false, interactive = false) {
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (/^(?:ASTRONHUB_.*(?:TOKEN|KEY)|SKILLHUB_TOKEN|PATH)$/i.test(name) ||
        (verify && /^(NODE_OPTIONS|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS|PYTHONPATH|PYTHONHOME)$/i.test(name))) delete env[name]
  }
  Object.assign(env, programEnvironment([program, ...programs.filter(p => p.kind !== program.kind || p.name !== program.name)]))
  return new Promise<{ exitCode: number; stdout: string; stderr: string; truncated: boolean }>((resolve, reject) => {
    const child = spawn(program.executable, args, {
      cwd: verify ? dirname(program.executable) : process.cwd(), env, shell: false, windowsHide: true,
      stdio: interactive ? 'inherit' : ['ignore', 'pipe', 'pipe'], ...(verify ? { timeout: 15_000 } : {})
    })
    const output = { stdout: '', stderr: '', truncated: false }
    for (const key of ['stdout', 'stderr'] as const) {
      const stream = child[key]
      stream?.setEncoding('utf8')
      stream?.on('data', (chunk: string) => {
        const available = 1024 * 1024 - output[key].length
        if (chunk.length > available) output.truncated = true
        output[key] += chunk.slice(0, available)
      })
    }
    child.once('error', () => reject(new CliError('Cannot start the managed executable', EXIT.filesystem)))
    child.once('close', code => resolve({ exitCode: code ?? EXIT.generic, ...output }))
  })
}

export async function verifyRuntime(program: Program) {
  const java = program.name === 'java'
  const result = await runProgram(program, [java ? '-version' : '--version'], [], true)
  const output = (result.stdout + '\n' + result.stderr).trim()
  const pattern = java ? /^(?:openjdk|java) version "([^"]+)"/m :
    program.name === 'python' ? /^Python (\S+)/m : /^v(\d+\.\d+\.\d+\S*)/m
  const actual = pattern.exec(output)?.[1]
  if (result.exitCode || !actual || actual !== program.version.replace(/^v/, '').split('+')[0]) {
    throw new CliError('Runtime did not report the requested version', EXIT.validation, { expected: program.version })
  }
}
