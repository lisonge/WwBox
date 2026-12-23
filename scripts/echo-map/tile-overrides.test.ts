import assert from 'node:assert/strict'
import { test } from 'node:test'
import Projection from 'ol/proj/Projection.js'
import { PNG } from 'pngjs'
import { createOfficialTileLayer } from '#src/features/echo-map/map/official-source.ts'
import {
  mapTileOverrides,
  officialTileUrl,
  tilePreviewUrl,
} from '#src/features/echo-map/data/official-asset-urls.ts'
import { mapTileOverridesSchema } from '#src/features/echo-map/domain/schema.ts'
import { readMapDataset } from './lib/map-data.ts'
import { optimizeMapTile } from './lib/optimize-map-tile.ts'
import { parseUploadImageUrl, verifyUploadedTile } from './lib/tile-upload.ts'

test('the map and export tile source use all six corrections without CDN resizing', async () => {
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
    assert.equal(tilePreviewUrl(entry.url, 320), entry.url)
    assert.match(entry.source, /^https:\/\//)
    source.dispose()
    layer.dispose()
  }
  assert.match(officialTileUrl('hash', 912, '912_0_1'), /hash\/912\/912_0_1.png$/)
  assert.notEqual(officialTileUrl('hash', 8, '912_1_1'), mapTileOverrides['912_1_1'].url)
})
test('tile imports reject other dimensions and preserve every pixel', () => {
  for (const [width, height] of [
    [512, 512],
    [1024, 512],
    [2048, 2048],
  ])
    assert.throws(() => optimizeMapTile(PNG.sync.write(new PNG({ width, height }))), /1024/)
  const image = new PNG({ width: 1024, height: 1024 })
  image.data.set([7, 11, 13, 0, 255, 128, 64, 255])
  const input = PNG.sync.write(image),
    encoded = optimizeMapTile(input)
  assert.ok(encoded.length <= input.length)
  assert.ok(PNG.sync.read(encoded).data.equals(image.data))
})
test('tile manifest and optional upload verify paths, CORS and image content', async () => {
  const url = 'https://prod-alicdn-community.kurobbs.com/forum/ok.png'
  assert.equal(parseUploadImageUrl({ code: 200, data: [url] }), url)
  assert.throws(() => parseUploadImageUrl({ code: 200, data: ['https://example.com/x.png'] }))
  for (const [id, path] of [
    ['912_1_1_1', url],
    ['912_1_1', 'http://example.com/x.png'],
    ['912_1_1', '/echo-map/tiles/../x.png'],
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
