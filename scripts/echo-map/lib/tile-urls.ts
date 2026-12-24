import { z } from 'zod'
import { mapTileUrlSchema } from '#src/features/echo-map/domain/schema.ts'
import { projectPath, readJson, writeJson } from './files.ts'
import { readUploadCredentials, uploadImage, verifyUploadedTile } from './tile-upload.ts'

const manifest = projectPath('data', 'generated', 'tile-urls.json')
const tileUrlsSchema = z.record(z.string().regex(/^[a-f0-9]{64}$/), mapTileUrlSchema)

export async function readTileUrls() {
  return tileUrlsSchema.parse(await readJson(manifest))
}

export async function publishTileImages(tiles: ReadonlyMap<string, Buffer>) {
  const urls = await readTileUrls()
  const hasNewTiles = [...tiles.keys()].some((hash) => !urls[hash])
  const credentials = hasNewTiles ? await readUploadCredentials() : undefined
  const cache = projectPath('artifacts', 'map-tile-upload')
  const jobs = tiles.entries()
  let verified = 0
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      for (const [hash, bytes] of jobs) {
        if (urls[hash]) await verifyUploadedTile(urls[hash], bytes)
        else urls[hash] = await uploadImage(bytes, 'webp', credentials!, cache)
        if (++verified % 25 === 0) console.log('Verified', verified, '/', tiles.size)
      }
    }),
  )
  if (hasNewTiles) {
    const sorted = Object.fromEntries(
      Object.keys(urls)
        .sort()
        .map((hash) => [hash, urls[hash]]),
    )
    await writeJson(manifest, tileUrlsSchema.parse(sorted))
  }
  return urls
}
