import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { mapTileOverridesSchema } from '#src/features/echo-map/domain/schema.ts'
import { projectPath, readJson, writeJson } from './lib/files.ts'
import { readMapDataset } from './lib/map-data.ts'
import { optimizeMapTile } from './lib/optimize-map-tile.ts'
import { publishTileImages } from './lib/tile-urls.ts'
import { assets, imageHash, imageRoot, saveImages } from './lib/images.ts'

const [tileId, input, source, flag] = process.argv.slice(2)
if (!tileId || !input || !source || (flag && flag !== '--upload'))
  throw Error('Usage: pnpm map:tile <tile ID> <PNG> <source URL> [--upload]')
const path = projectPath('data', 'supplemental', 'map-tile-overrides.json')
const overrides = mapTileOverridesSchema.parse(await readJson(path))
const dataset = await readMapDataset()
if (!dataset.states.some((s) => s.tileIds.includes(tileId)))
  throw Error('Unknown base tile ' + tileId)
const key = 'echo-map/tiles/' + tileId + '.webp'
if (new URL(source).protocol !== 'https:') throw Error('Expected an HTTPS source')
const bytes = optimizeMapTile(await readFile(input))
const out = join(imageRoot, 'echo-map', 'tiles')
await mkdir(out, { recursive: true })
await writeFile(join(imageRoot, key), bytes)
if (flag === '--upload') {
  const sha256 = imageHash(bytes)
  const urls = await publishTileImages(new Map([[sha256, bytes]]))
  const url = urls[sha256]
  assets[key] = { sha256, url }
  await saveImages()
  await writeJson(path, mapTileOverridesSchema.parse({ ...overrides, [tileId]: { url, source } }))
  console.log(tileId, bytes.length, url)
} else {
  console.log('Prepared local tile. Use --upload to publish:', key)
}
