import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  encodeFloorCoverage,
  mergeFloorAlpha,
} from '#root/scripts/echo-map/lib/map/floor-coverage.ts'
import { floorCoverageTileSchema, mapDataSchema } from './domain/schema.ts'
import {
  createFloorCoverage,
  floorGroupsInViewport,
  floorsAtCoordinate,
} from './domain/floor-coverage.ts'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import type { MapStateDefinition } from './domain/types.ts'

const dataset = await readMapDataset()

describe('generated floor coverage', () => {
  it('finds floors at a point using the occupied pixels and each floor’s tile list', () => {
    const reference = dataset.states[0]
    if (!reference) throw new Error('Missing map state')
    const state: MapStateDefinition = {
      ...reference,
      layeredMaps: [
        {
          id: 'a',
          name: '甲区域',
          coverage: [
            { tile: '0_1.png', size: 4, runs: [[5, 6]] },
            { tile: '-1_0.png', size: 4, runs: [[0, 16]] },
          ],
          floors: [
            { id: 'a1', name: '甲上层', layeredMapId: 'a', tiles: ['/a/1/0_1.png'] },
            {
              id: 'a2',
              name: '甲下层',
              layeredMapId: 'a',
              tiles: ['/a/2/0_1.png', '/a/2/-1_0.png'],
            },
            { id: 'a3', name: '无瓦片层', layeredMapId: 'a', tiles: [] },
          ],
        },
        {
          id: 'b',
          name: '乙区域',
          coverage: [{ tile: '0_1.png', size: 4, runs: [[5, 7]] }],
          floors: [{ id: 'b1', name: '乙层', layeredMapId: 'b', tiles: ['/b/1/0_1.png'] }],
        },
      ],
    }
    const coverage = createFloorCoverage(state)
    const idsAt = (coordinate: [number, number] | null) =>
      floorsAtCoordinate(
        coverage,
        coordinate ? [(coordinate[0] * 850) / 4, (coordinate[1] * 850) / 4] : null,
      ).map(({ id }) => id)
    assert.deepEqual(idsAt([1.5, 2.5]), ['a1', 'a2', 'b1'])
    assert.deepEqual(idsAt([2.5, 2.5]), ['b1'])
    assert.deepEqual(idsAt([0.5, 2.5]), [])
    assert.deepEqual(idsAt([-3, -1]), ['a2'])
    assert.deepEqual(idsAt([-4, 0]), ['a2'])
    assert.deepEqual(idsAt([0, 0]), [])
    assert.deepEqual(idsAt([-4, -4]), [])
    assert.deepEqual(idsAt([100, 100]), [])
    assert.deepEqual(idsAt([Number.NaN, 2]), [])
    assert.deepEqual(idsAt(null), [])
  })

  it('detects every group whose opaque footprint intersects the viewport', () => {
    const reference = dataset.states[0]
    if (!reference) throw new Error('Missing map state')
    const state: MapStateDefinition = {
      ...reference,
      layeredMaps: [
        {
          id: 'large',
          name: '大区域',
          floors: [],
          coverage: [{ tile: '0_1.png', size: 4, runs: [[0, 16]] }],
        },
        {
          id: 'small',
          name: '小区域',
          floors: [],
          coverage: [{ tile: '0_1.png', size: 4, runs: [[5, 6]] }],
        },
      ],
    }
    const coverage = createFloorCoverage(state)
    assert.deepEqual(
      floorGroupsInViewport(
        coverage,
        [1.25, 2.25, 1.75, 2.75].map((value) => (value * 850) / 4),
      ),
      ['large', 'small'],
    )
    assert.deepEqual(
      floorGroupsInViewport(
        coverage,
        [3.9, 1, 5, 2].map((value) => (value * 850) / 4),
      ),
      ['large'],
    )
    assert.deepEqual(
      floorGroupsInViewport(
        coverage,
        [4, 1, 5, 2].map((value) => (value * 850) / 4),
      ),
      [],
    )
    assert.deepEqual(
      floorGroupsInViewport(
        coverage,
        [0, 3, 1, 4].map((value) => (value * 850) / 4),
      ),
      ['large'],
    )
  })

  it('unions sibling alpha masks, excludes transparent pixels and keeps interval gaps', () => {
    const mask = new Uint8Array(16)
    const image = (alphas: number[]) => ({
      width: 4,
      height: 4,
      data: Uint8Array.from(alphas.flatMap((alpha) => [255, 255, 255, alpha])),
    })
    mergeFloorAlpha(mask, image([255, 255, 0, 15, 0, 0, 0, 0, 16, 255, 255, 0, 0, 0, 0, 255]), 4)
    mergeFloorAlpha(mask, image([0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4)
    assert.deepEqual(encodeFloorCoverage('-7_1.png', mask, 4), {
      tile: '-7_1.png',
      size: 4,
      runs: [
        [0, 3],
        [8, 11],
        [15, 16],
      ],
    })
    assert.deepEqual(encodeFloorCoverage('0_1.png', new Uint8Array(16), 4).runs, [])
  })

  it('maps source pixels conservatively when images differ in resolution', () => {
    const mask = new Uint8Array(16)
    mergeFloorAlpha(mask, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }, 4)
    assert.deepEqual(encodeFloorCoverage('0_1.png', mask, 4).runs, [[0, 16]])
    const tiny = new Uint8Array(1)
    mergeFloorAlpha(
      tiny,
      {
        width: 2,
        height: 2,
        data: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]),
      },
      1,
    )
    assert.deepEqual([...tiny], [1])
    assert.throws(
      () => mergeFloorAlpha(mask, { width: 2, height: 2, data: new Uint8Array(3) }, 4),
      /Invalid floor image dimensions/,
    )
  })

  it('rejects overlapping, unsorted, adjacent or out-of-range intervals and unknown tiles', () => {
    for (const runs of [
      [[3, 2]],
      [[0, 17]],
      [
        [0, 3],
        [2, 4],
      ],
      [
        [0, 3],
        [3, 4],
      ],
      [
        [5, 6],
        [1, 2],
      ],
    ]) {
      assert.equal(
        floorCoverageTileSchema.safeParse({ tile: '0_1.png', size: 4, runs }).success,
        false,
      )
    }
    const changed = structuredClone({
      states: dataset.states,
      source: dataset.source,
      version: dataset.version,
    })
    const group = changed.states
      .flatMap(({ layeredMaps }) => layeredMaps)
      .find(({ coverage }) => coverage.length)
    if (!group?.coverage[0]) throw new Error('Missing coverage')
    group.coverage[0].tile = '9999_9999.png'
    assert.equal(mapDataSchema.safeParse(changed).success, false)
  })

  it('distinguishes the three real groups sharing tile -7_1 and leaves transparent space unassigned', () => {
    const state = dataset.states.find(({ id }) => id === 8) ?? null
    const coverage = createFloorCoverage(state)
    const viewportAt = (x: number, y: number): [number, number, number, number] => [
      ((x - 0.1) * 850) / 1024,
      ((y - 0.1) * 850) / 1024,
      ((x + 0.1) * 850) / 1024,
      ((y + 0.1) * 850) / 1024,
    ]
    assert.deepEqual(floorGroupsInViewport(coverage, viewportAt(-6502.5, 450.5)), ['56'])
    assert.deepEqual(floorGroupsInViewport(coverage, viewportAt(-6525.5, 455.5)), ['57'])
    assert.deepEqual(floorGroupsInViewport(coverage, viewportAt(-6744.5, -0.5)), ['58'])
    assert.deepEqual(floorGroupsInViewport(coverage, viewportAt(-7160, 1010)), [])
    assert.deepEqual(
      [
        ...new Set(
          floorsAtCoordinate(coverage, [(-6502.5 * 850) / 1024, (450.5 * 850) / 1024]).map(
            ({ layeredMapId }) => layeredMapId,
          ),
        ),
      ],
      ['56'],
    )
    assert.deepEqual(
      [
        ...new Set(
          floorsAtCoordinate(coverage, [(-6525.5 * 850) / 1024, (455.5 * 850) / 1024]).map(
            ({ layeredMapId }) => layeredMapId,
          ),
        ),
      ],
      ['57'],
    )
    assert.deepEqual(floorsAtCoordinate(coverage, [(-7160 * 850) / 1024, (1010 * 850) / 1024]), [])
    for (const state of dataset.states) {
      for (const group of state.layeredMaps) {
        const tiles = new Set(
          group.floors.flatMap(({ tiles }) => tiles.map((tile) => tile.split('/').at(-1))),
        )
        assert.deepEqual(new Set(group.coverage.map(({ tile }) => tile)), tiles)
      }
    }
  })
})
