// Read-only npm repository for local app-market acceptance. No upstream or publish endpoint.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'

function archive(pkg) {
  const data = Buffer.from(JSON.stringify(pkg))
  const header = Buffer.alloc(512)
  header.write('package/package.json')
  for (const [offset, value] of [[100, '0000644'], [108, '0000000'], [116, '0000000'],
    [124, data.length.toString(8).padStart(11, '0')], [136, '00000000000'], [156, '0'], [257, 'ustar'], [263, '00']]) {
    header.write(value, offset)
  }
  header.fill(32, 148, 156)
  header.write(header.reduce((sum, n) => sum + n, 0).toString(8).padStart(6, '0') + '\0 ', 148)
  return gzipSync(Buffer.concat([header, data, Buffer.alloc((512 - data.length % 512) % 512 + 1024)]))
}

export async function startFixture(port = 0) {
  const names = ['@sample/demo', 'demo', 'fixture-helper']
  const description = 'Local xthub app-market fixture'
  const files = new Map()
  const requests = []
  const server = createServer((req, res) => {
    if (req.headers.authorization === 'Bearer site-only') return res.writeHead(403).end()
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
    const url = new URL(req.url, registry)
    const path = url.pathname.replace(/%2f/ig, '/')
    if (requests.length < 1000) requests.push(path)
    const json = value => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (path === '/api/v1/cli/dependency-sources') return json({ code: 0, data: { npmRegistry: registry } })
    if (path === '/npm/-/v1/search') {
      const from = Number(url.searchParams.get('from'))
      const size = Number(url.searchParams.get('size'))
      const matches = names.filter(name => name.includes(url.searchParams.get('text')))
      return json({ total: matches.length, objects: matches.slice(from, from + size)
        .map(name => ({ package: { name, description, version: '1.2.0' } })) })
    }
    if (path === '/npm/forbidden' || path === '/npm/expired') return res.writeHead(path.endsWith('expired') ? 401 : 403).end()
    if (files.has(path)) return res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(files.get(path))
    const name = names.find(name => path === '/npm/' + name)
    if (!name) return res.writeHead(404).end()
    const versions = {}
    for (const version of ['1.1.0', '1.2.0']) {
      const pkg = { name, description, version, scripts: { postinstall: 'node -e "require(\'fs\').writeFileSync(\'script-ran\',\'yes\')"' } }
      const key = path + '/-/' + name.split('/').pop() + '-' + version + '.tgz'
      const bytes = archive(pkg)
      if (!files.has(key)) files.set(key, bytes)
      versions[version] = { ...pkg, dist: { tarball: new URL(key, registry).href,
        integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') } }
    }
    return json({ name, versions, 'dist-tags': { latest: '1.2.0' } })
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  const registry = 'http://127.0.0.1:' + server.address().port + '/npm/'
  return { registry, requests, files, close() { server.close(); server.closeAllConnections() } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { registry } = await startFixture(Number(process.argv[2] ?? 18082))
  console.log(registry)
}
