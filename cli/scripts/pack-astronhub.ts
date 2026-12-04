import { resolve } from 'node:path'
import { sync as spawnSync } from 'cross-spawn'
import { buildAstronhub } from './build-astronhub'

const outputDirectory = process.argv[2]
if (!outputDirectory) throw new Error('Pass an output directory for the AstronHub CLI archive')

const packageDirectory = resolve(outputDirectory, 'package')
// The web distribution is shared by all deployments. Users configure the site after installing.
await buildAstronhub(packageDirectory, '')
const packed = spawnSync('npm', ['pack', packageDirectory, '--pack-destination', outputDirectory, '--ignore-scripts'], {
  encoding: 'utf8',
})
if (packed.error || packed.status !== 0) {
  throw new Error(`npm pack failed: ${packed.error?.message ?? packed.stderr}`)
}
