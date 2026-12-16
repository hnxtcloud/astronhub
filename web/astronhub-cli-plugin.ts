import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Plugin } from 'vite'

const run = promisify(execFile)
const archiveDirectory = 'registry/cli'

export function astronhubCliPlugin(cliRoot: string, basePath: string): Plugin {
  const { name, version } = JSON.parse(readFileSync(join(cliRoot, 'astronhub/package.json'), 'utf8')) as {
    name: string
    version: string
  }
  const filename = `${name}-${version}.tgz`
  const archivePath = `${archiveDirectory}/${filename}`
  const metadataPath = `${archiveDirectory}/${name}/latest.json`
  const metadata = (archive: Buffer) => JSON.stringify({
    version, byteSize: archive.length, sha256: createHash('sha256').update(archive).digest('hex'),
  })

  async function pack(): Promise<Buffer> {
    const directory = await mkdtemp(join(tmpdir(), `${name}-`))
    try {
      await run('bun', ['run', 'scripts/pack-astronhub.ts', directory], { cwd: cliRoot })
      return await readFile(join(directory, filename))
    } catch (error) {
      throw new Error(`Could not package ${name}. Run "make cli-install" from the repository root and check that Bun and npm are available.`, { cause: error })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  let devArchive: Promise<Buffer> | undefined
  return {
    name: `${name}-distribution`,
    config: () => ({
      define: { __ASTRONHUB_CLI_ARCHIVE_PATH__: JSON.stringify(`/${archivePath}`) },
    }),
    async generateBundle() {
      const archive = await pack()
      this.emitFile({ type: 'asset', fileName: archivePath, source: archive })
      this.emitFile({ type: 'asset', fileName: metadataPath, source: metadata(archive) })
    },
    configureServer(server) {
      // Register after Vite's Host check and before the SPA's HTML fallback.
      return () => {
        server.middlewares.use(async (request, response, next) => {
          const pathname = (request.originalUrl ?? request.url ?? '').split('?')[0]
          if (!pathname.startsWith(`${basePath}${archiveDirectory}/`)) return next()
          if (pathname !== `${basePath}${archivePath}` && pathname !== `${basePath}${metadataPath}`) {
            response.writeHead(404).end()
            return
          }
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end()
            return
          }
          try {
            const archive = await (devArchive ??= pack())
            if (pathname === `${basePath}${metadataPath}`) {
              const body = metadata(archive)
              response.writeHead(200, {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body),
                'Cache-Control': 'no-store',
              })
              response.end(request.method === 'HEAD' ? undefined : body)
              return
            }
            response.writeHead(200, {
              'Content-Type': 'application/gzip',
              'Content-Disposition': `attachment; filename="${filename}"`,
              'Content-Length': archive.length,
              'Cache-Control': 'no-cache',
            })
            response.end(request.method === 'HEAD' ? undefined : archive)
          } catch (error) {
            devArchive = undefined
            next(error)
          }
        })
      }
    },
  }
}
