import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { mapDataSchema } from '#src/features/echo-map/domain/schema.ts'
import { projectPath, readJson, writeJson } from './lib/files.ts'
import { fetchBytes } from './lib/http.ts'
import { imageHash, imageRoot } from './lib/images.ts'
import { officialTilePaths, officialTileUrl } from './lib/map/tiles.ts'
import { publishTileImages } from './lib/tile-urls.ts'

const file = projectPath('public', 'data', 'map-data.json')
const raw = await readJson<ReturnType<typeof mapDataSchema.parse>>(file)
const map = mapDataSchema.parse(raw)
const { mapResourceHash, tileWidth } = map.source
const paths = officialTilePaths(map.states).sort()
if (!/^[\w-]+$/.test(mapResourceHash)) throw Error('Invalid map resource hash')
const root = join(imageRoot, 'echo-map', 'tiles', mapResourceHash)
const downloads = paths.values()
const hashes = new Map<string, string>()
const unique = new Map<string, Buffer>()
const suffix = `?x-oss-process=image/format,webp/resize,w_${tileWidth},h_${tileWidth}`

await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (const path of downloads) {
      if (!/^(?:[\w-]+\/)+[\w-]+\.png$/.test(path)) throw Error('Invalid tile path: ' + path)
      const target = join(root, path.replace(/\.png$/, '.webp'))
      const existing = map.source.tileUrls[path]
      const cached = existsSync(target)
      const bytes = cached
        ? await readFile(target)
        : Buffer.from(await fetchBytes(existing ?? officialTileUrl(mapResourceHash, path) + suffix))
      if (bytes.toString('ascii', 8, 12) !== 'WEBP') throw Error('Invalid WebP: ' + path)
      if (!cached) {
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, bytes)
      }
      const hash = imageHash(bytes)
      hashes.set(path, hash)
      unique.set(hash, bytes)
      if (hashes.size % 100 === 0) console.log('Prepared', hashes.size, '/', paths.length)
    }
  }),
)
console.log('Tile paths:', paths.length, 'unique images:', unique.size)
const urls = await publishTileImages(unique)
const tileUrls = Object.fromEntries(paths.map((path) => [path, urls[hashes.get(path)!]]))
await writeJson(
  file,
  { ...raw, source: { ...raw.source, tileUrls } },
  { compact: true, skipUnchanged: true },
)
console.log('Published tiles:', paths.length, 'verified images:', unique.size)
