import { createServer } from 'node:http'
import { createInterface } from 'node:readline/promises'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'
import { Catalog, parseResource } from './catalog'
import { manageMcp } from './mcp'

const port = 47836
type Approval = { coordinate: string; agent: string }

// Accept a single browser request. The site and working directory come exclusively from the CLI.
export function installBridge(catalog: Catalog, confirm: (description: string) => Promise<boolean>, approved?: Approval) {
  const origin = new URL(catalog.site).origin
  let busy = false
  const server = createServer(async (request, response) => {
    function finish(status: number) {
      response.writeHead(status, { 'Cache-Control': 'no-store', Connection: 'close' }).end()
    }
    if (request.headers.host !== 'localhost:' + port || request.headers.origin !== origin ||
        request.url !== '/mcp/install') return finish(403)
    response.setHeader('Access-Control-Allow-Origin', origin)
    if (request.method === 'OPTIONS') {
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type')
      response.setHeader('Access-Control-Allow-Methods', 'POST')
      response.setHeader('Access-Control-Allow-Private-Network', 'true')
      return finish(204)
    }
    if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json' ||
        !(Number(request.headers['content-length']) <= 2048)) return finish(400)
    if (busy) return finish(409)
    busy = true
    try {
      let text = ''
      for await (const chunk of request) text += chunk
      const { coordinate, agent, site } = JSON.parse(text)
      if (site !== catalog.site || !['codex', 'claude-code', 'generic'].includes(agent) ||
          typeof coordinate !== 'string') return finish(400)
      if (approved && (coordinate !== approved.coordinate || agent !== approved.agent)) return finish(403)
      const ref = parseResource(coordinate)
      if (ref.kind !== 'mcp' || !ref.version || !/^[1-9][0-9]*$/.test(ref.version)) return finish(400)
      const plan = await manageMcp(catalog, ref, 'install', { agent, dryRun: true })
      if (!('localPackage' in plan) || !plan.localPackage) return finish(400)
      const description = [catalog.site, coordinate, agent, plan.path,
        ...plan.localPackage.files.map(file => file.fileName + ' ' + file.sha256)].join('\n')
      if (!approved && !await confirm(description)) return finish(403)
      if (response.destroyed || !server.listening) return finish(408)
      await manageMcp(catalog, ref, 'install', { agent, expectPlanSha256: plan.planSha256, yes: true })
      if (plan.localPackage.configDir) process.stderr.write('Local MCP configuration: ' + plan.localPackage.configDir + '\n')
      finish(204)
      server.close()
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'MCP installation failed')
      finish(422)
    } finally {
      busy = false
    }
  })
  return server
}

export async function serveInstallBridge(catalog: Catalog, approved?: Approval) {
  if (!approved && !process.stdin.isTTY) throw new CliError('An interactive terminal is required', EXIT.usage)
  const input = approved ? undefined : createInterface({ input: process.stdin, output: process.stderr })
  const server = installBridge(catalog, async description =>
    !!input && /^y(es)?$/i.test((await input.question(description + '\nInstall this MCP package? [y/N] ')).trim()), approved)
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.once('close', resolve)
      function stop() {
        server.close()
        server.closeAllConnections()
        input?.close()
      }
      input?.on('SIGINT', stop)
      server.listen(port, '127.0.0.1', () => {
        process.stderr.write('Ready for one local MCP installation from ' + catalog.site + ' (10 minutes).\n')
        const timeout = setTimeout(stop, 600000)
        timeout.unref()
        server.once('close', () => clearTimeout(timeout))
      })
    })
  } finally {
    input?.close()
  }
}
