// Run with Node 22+. Only opt in on a trusted host using an approved bundle and test credentials.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const env = process.env
const enabled = env.ASTRONHUB_ENTERPRISE_AI === '1'
const checks = []
let stage = 'configuration'
const output = result => process.stdout.write(JSON.stringify(result) + '\n')

class CheckFailure extends Error {}
function requireCheck(condition, reason) {
  if (!condition) throw new CheckFailure(reason)
}

function required(name) {
  const value = env[name]?.trim()
  requireCheck(value, 'missing-' + name)
  return value
}

function service(name) {
  const key = 'ASTRONHUB_' + name + '_KEY'
  const url = 'ASTRONHUB_' + name + '_URL'
  const endpoint = new URL(required(url))
  requireCheck(['https:', 'http:'].includes(endpoint.protocol) && !endpoint.username && !endpoint.password &&
    !/[?#]/.test(endpoint.href), 'invalid-' + url)
  requireCheck(endpoint.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) ||
    env.ASTRONHUB_ENTERPRISE_ALLOW_HTTP === '1', 'plaintext-' + url)
  return { [key]: required(key), [url]: endpoint.href }
}

// Never expose the query or resource IDs on the OS command line. Execute the real bundled entry with
// its normal process.argv, passing only its own service credentials and a fresh, nonexistent config path.
const runner = [
  "let input = ''; process.stdin.setEncoding('utf8')",
  'for await (const part of process.stdin) input += part',
  'const { entry, file, args } = JSON.parse(input)',
  "process.argv = [process.execPath, file, ...args, '--json', '--non-interactive']",
  'await import(entry)'
].join('\n')

async function acceptance() {
  requireCheck(Number(process.versions.node.split('.')[0]) >= 22, 'node-22-required')
  requireCheck(process.argv.length <= 3, 'unexpected-arguments')
  const file = process.argv[2] ? resolve(process.argv[2]) :
    fileURLToPath(new URL('../dist/astronhub-cli/bin/astronhub.mjs', import.meta.url))
  requireCheck(file.endsWith('.mjs') && (await stat(file).catch(() => null))?.isFile(), 'missing-bundle')
  const entry = pathToFileURL(file).href
  const modelEnv = service('NEW_API')
  const kbEnv = service('WEKNORA')
  const model = required('ASTRONHUB_EXPECT_MODEL')
  const endpoint = required('ASTRONHUB_EXPECT_ENDPOINT')
  const quota = required('ASTRONHUB_EXPECT_QUOTA')
  const kb = required('ASTRONHUB_EXPECT_KB')
  const query = required('ASTRONHUB_AI_QUERY')
  const hit = required('ASTRONHUB_EXPECT_HIT')
  const denied = env.ASTRONHUB_DENIED_KB?.trim()
  const kbId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/
  requireCheck(kbId.test(kb) && (!denied || (denied !== kb && kbId.test(denied))), 'invalid-kb')
  requireCheck(!model.startsWith('-') && !query.startsWith('-') && model.length <= 512 && query.length <= 4096,
    'invalid-model-or-query')
  requireCheck(quota === 'unlimited' || (/^(?:>=)?\d+(?:\.\d+)?$/.test(quota) &&
    Number.isFinite(Number(quota.replace(/^>=/, '')))), 'invalid-quota')
  const base = { ASTRONHUB_HOME: join(tmpdir(), 'astronhub-acceptance-' + randomUUID()) }
  for (const key of ['SystemRoot', 'WINDIR', 'NODE_EXTRA_CA_CERTS']) {
    if (env[key]) base[key] = env[key]
  }

  const run = (label, args, expectDenied = false) => {
    stage = label
    return new Promise((accept, reject) => {
      const child = execFile(process.execPath, ['--input-type=module', '--eval', runner], {
        windowsHide: true, timeout: 40_000, maxBuffer: 16 * 1024 * 1024,
        env: { ...base, ...(args[0] === 'model' ? modelEnv : kbEnv) }
      }, (error, stdout, stderr) => {
        // Discard all CLI text and response data on failure. Never serialize Error, stdout or stderr.
        if (error) {
          let details
          try { details = JSON.parse(stderr) } catch { /* No parseable CLI diagnostic. */ }
          const status = details?.details?.status
          const httpError = details?.ok === false && Number.isInteger(status) && status >= 400 && status < 600
          if (expectDenied && httpError && [403, 404].includes(status)) return accept(true)
          const reason = httpError ? 'http-' + status : error.killed ? 'timeout' : 'cli-failed'
          return reject(new CheckFailure(reason))
        }
        if (expectDenied) return reject(new CheckFailure('unexpected-access'))
        let result
        try { result = JSON.parse(stdout) } catch { /* Report only the failing stage. */ }
        if (result?.ok !== true) return reject(new CheckFailure('invalid-response'))
        accept(result)
      })
      child.stdin.on('error', () => reject(new CheckFailure('cli-input')))
      child.stdin.end(JSON.stringify({ entry, file, args }))
    })
  }

  const models = await run('model-list', ['model', 'list'])
  requireCheck(models.items?.some(item => item.id === model), 'expected-model-missing')
  checks.push(stage)
  const details = await run('model-info', ['model', 'info', model])
  requireCheck(details.item?.id === model && details.item.supported_endpoint_types?.includes(endpoint),
    'expected-endpoint-not-advertised')
  checks.push(stage)
  const checked = await run('model-check', ['model', 'check', model])
  requireCheck(checked.id === model && checked.verified === 'catalog', 'catalog-check-failed')
  checks.push(stage)
  const { quota: usage } = await run('model-quota', ['model', 'quota'])
  const amount = Number(quota.replace(/^>=/, ''))
  requireCheck(usage && (quota === 'unlimited' ? usage.unlimited_quota === true :
    usage.unlimited_quota === false && Number.isFinite(usage.total_available) &&
    (quota.startsWith('>=') ? usage.total_available >= amount : usage.total_available === amount)), 'quota-mismatch')
  checks.push(stage)

  const bases = await run('kb-list', ['kb', 'list'])
  requireCheck(bases.items?.some(item => item.id === kb), 'expected-kb-missing')
  requireCheck(!denied || !bases.items.some(item => item.id === denied), 'denied-kb-visible')
  checks.push(stage)
  const info = await run('kb-info', ['kb', 'info', kb])
  requireCheck(info.item?.id === kb, 'kb-mismatch')
  checks.push(stage)
  const result = await run('kb-search', ['kb', 'search', query, '--kb', kb, '--limit', '10'])
  requireCheck(result.id === kb && result.items?.length > 0 &&
    result.items.every(item => item.knowledge_base_id === kb), 'empty-or-unverified-kb')
  requireCheck(result.items.some(item => item.content?.includes(hit)), 'expected-passage-missing')
  checks.push(stage)
  if (denied) {
    await run('kb-denied-info', ['kb', 'info', denied], true)
    checks.push(stage)
    await run('kb-denied-search', ['kb', 'search', query, '--kb', denied, '--limit', '1'], true)
    checks.push(stage)
  }
  return { status: 'passed', checks, negativeAccess: denied ? 'passed' : 'skipped' }
}

if (!enabled) {
  output({ status: 'skipped', reason: 'set-ASTRONHUB_ENTERPRISE_AI-to-1' })
} else {
  try { output(await acceptance()) } catch (error) {
    output({ status: 'failed', checks, stage, reason: error instanceof CheckFailure ? error.message : 'invalid-input-or-bundle' })
    process.exitCode = 1
  }
}
