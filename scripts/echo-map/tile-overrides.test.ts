import assert from 'node:assert/strict'
import { test } from 'node:test'
import Projection from 'ol/proj/Projection.js'
import { PNG } from 'pngjs'
import { createOfficialTileLayer } from '#src/features/echo-map/map/official-source.ts'
import { mapTileOverrides } from '#src/features/echo-map/data/official-asset-urls.ts'
import { mapTileOverridesSchema } from '#src/features/echo-map/domain/schema.ts'
import { readMapDataset } from './lib/map-data.ts'
import { optimizeMapTile } from './lib/optimize-map-tile.ts'
import { parseUploadImageUrl, verifyUploadedTile } from './lib/tile-upload.ts'

test('the map and export tile source request all six corrections as WebP', async () => {
  const d = await readMapDataset()
  const projection = new Projection({ code: 'KURO:CRS-SIMPLE', units: 'pixels' })
  for (const id of ['8_-1_0', '912_1_1', '909_1_1', '909_1_2', '909_2_1', '909_2_2']) {
    const [stateId, x, y] = id.split('_').map(Number)
    const state = d.states.find((s) => s.id === stateId)!
    const layer = createOfficialTileLayer(state, d.source)
    const source = layer.getSource()!
    const url = source.getTileUrlFunction()(
      [0, x - state.tileExtent.minTileX, state.tileExtent.maxTileY - y],
      1,
      projection,
    )
    const entry = mapTileOverrides[id]
    assert.equal(url, entry.url)
    assert.match(entry.url, /\.webp$/)
    assert.match(entry.source, /^https:\/\//)
    source.dispose()
    layer.dispose()
  }
})
test('regular and reverse gravity layers use the published WebP for each coordinate', async () => {
  const { states, source } = await readMapDataset()
  const projection = new Projection({ code: 'KURO:CRS-SIMPLE', units: 'pixels' })
  for (const state of states) {
    for (const gravity of [1, 2] as const) {
      const layer = createOfficialTileLayer(state, source, gravity)
      const getUrl = layer.getSource()!.getTileUrlFunction()
      const { minTileX, maxTileX, minTileY, maxTileY } = state.tileExtent
      for (let x = minTileX; x <= maxTileX; x++) {
        for (let y = minTileY; y <= maxTileY; y++) {
          const id = `${state.id}_${x}_${y}`
          const path = gravity === 1 ? `/${id}.png` : `/2/${x}_${y}.png`
          const url = getUrl([0, x - minTileX, maxTileY - y], 1, projection)
          const exists =
            gravity === 1 ? state.tileIds.includes(id) : state.gravityTiles.includes(path)
          if (!exists) assert.equal(url, undefined)
          else {
            const override = gravity === 1 ? mapTileOverrides[id]?.url : undefined
            assert.equal(url, override ?? source.tileUrls[state.id + path])
            assert.match(url!, /\.webp$/)
          }
        }
      }
      layer.getSource()!.dispose()
      layer.dispose()
    }
  }
})
test('tile imports reject other dimensions and produce a verifiable WebP', async () => {
  for (const [width, height] of [
    [512, 512],
    [1024, 512],
    [2048, 2048],
  ])
    assert.throws(() => optimizeMapTile(PNG.sync.write(new PNG({ width, height }))), /1024/)
  const image = new PNG({ width: 1024, height: 1024, fill: true })
  image.data.set([7, 11, 13, 0, 255, 128, 64, 255])
  const input = PNG.sync.write(image),
    encoded = optimizeMapTile(input)
  assert.ok(encoded.length <= input.length)
  assert.equal(encoded.toString('ascii', 8, 12), 'WEBP')
  const url = 'https://prod-alicdn-community.kurobbs.com/forum/tile.webp'
  assert.equal(parseUploadImageUrl({ code: 200, data: [url] }), url)
  const response = async () =>
    new Response(new Uint8Array(encoded), {
      headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'image/webp' },
    })
  await verifyUploadedTile(url, encoded, response)
  await assert.rejects(verifyUploadedTile(url, encoded.subarray(1), response), /content changed/)
})
test('tile manifest and optional upload verify paths, CORS and image content', async () => {
  const url = 'https://prod-alicdn-community.kurobbs.com/forum/ok.png'
  assert.equal(parseUploadImageUrl({ code: 200, data: [url] }), url)
  assert.throws(() => parseUploadImageUrl({ code: 200, data: ['https://example.com/x.png'] }))
  for (const [id, path] of [
    ['912_1_1_1', 'https://prod-alicdn-community.kurobbs.com/forum/tile.webp'],
    ['912_1_1', url],
    ['912_1_1', 'http://example.com/x.webp'],
    ['912_1_1', '/echo-map/tiles/../x.webp'],
  ])
    assert.equal(
      mapTileOverridesSchema.safeParse({ [id]: { source: url, url: path } }).success,
      false,
    )
  const image = new PNG({ width: 8, height: 8, fill: true })
  const bytes = PNG.sync.write(image)
  const response = async () =>
    new Response(new Uint8Array(bytes), { headers: { 'Access-Control-Allow-Origin': '*' } })
  await verifyUploadedTile(url, bytes, response)
  await assert.rejects(
    verifyUploadedTile(url, bytes, async () => new Response(new Uint8Array(bytes))),
    /CORS/,
  )
  image.data[3] = 255
  await assert.rejects(verifyUploadedTile(url, PNG.sync.write(image), response), /pixels/)
})
