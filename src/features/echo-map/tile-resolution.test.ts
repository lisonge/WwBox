import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import Projection from 'ol/proj/Projection.js'
import { createOfficialTileLayer } from './map/official-source.ts'
import { calculateTileExtent, gameToMapCoordinate, layeredTileExtent } from './domain/projection.ts'
import { createMapView } from './map/viewport.ts'
import { gameScaleForResolution } from './map/map-scale.ts'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'

const dataset = await readMapDataset()

describe('tile image resolution independence', () => {
  for (const tileWidth of [512, 1024, 2048, 4096])
    it(`keeps a ${tileWidth}-pixel image within the same 850-unit tile at the same zoom`, () => {
      const state = {
        id: 8,
        name: '测试地图',
        tileIds: ['8_0_1'],
        gravityTiles: ['/2/0_1.png'],
        tileExtent: calculateTileExtent(['8_0_1']),
        layeredMaps: [],
      }
      const view = createMapView(
        state,
        new Projection({ code: 'TEST:TILE-SCALE', units: 'pixels' }),
      )
      for (const gravity of [1, 2] as const) {
        const layer = createOfficialTileLayer(state, { ...dataset.source, tileWidth }, gravity)
        const grid = layer.getSource()?.getTileGrid()
        assert.deepEqual(grid?.getTileCoordExtent([0, 0, 0]), [0, 0, 850, 850])
        assert.equal(grid?.getResolution(0), 850 / tileWidth)
        assert.deepEqual(layeredTileExtent('/floor/0_1.png'), [0, 0, 850, 850])
        for (const zoom of [-2, -1, 0, 1, 3]) {
          view.setZoom(zoom)
          const resolution = view.getResolution() ?? NaN
          assert.equal(resolution, 2 ** -zoom)
          assert.equal(gameScaleForResolution(resolution), resolution)
          assert.equal(850 / resolution, 850 * 2 ** zoom)
          assert.deepEqual(gameToMapCoordinate(-425, -425), [425, 425])
        }
        layer.getSource()?.dispose()
        layer.dispose()
      }
    })
})
