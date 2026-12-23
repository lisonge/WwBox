import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { assets } from './lib/images.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { splitMarkerAtlas } from './lib/map/marker-atlas.ts'
import { supplementalMarker } from './lib/map/marker-icons.ts'
import { readMapDataset } from './lib/map-data.ts'
import sources from '#root/data/echo-map/generated/marker-sources.json' with { type: 'json' }

test('WorldMapIcon locates the same sprite in aligned and staggered columns, rejecting changed pixels', () => {
  const tile = new PNG({ width: 128, height: 128 })
  tile.data.fill(123)
  const ids = new Map([[createHash('sha256').update(tile.data).digest('hex'), 'target']])
  for (const [x, y] of [
    [136, 4],
    [4, 100],
  ]) {
    const atlas = new PNG({ width: 268, height: 232 })
    PNG.bitblt(tile, atlas, 0, 0, 128, 128, x, y)
    const result = splitMarkerAtlas(PNG.sync.write(atlas), ids).get('target')
    assert.ok(result)
    assert.deepEqual([result.x, result.y], [x, y])
    assert.deepEqual(PNG.sync.read(result.png).data, tile.data)
    atlas.data[(y * atlas.width + x) * 4]++
    assert.equal(splitMarkerAtlas(PNG.sync.write(atlas), ids).size, 0)
  }
})

test('manual supplements match only the requested ID and retain local provenance', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'marker-test-'))
  t.after(() => dir.remove())
  const path = join(dir.path, 'test.png')
  writeFileSync(path, PNG.sync.write(new PNG({ width: 8, height: 8 })))
  const url = '/echo-map/icons/navigation/test.webp'
  assert.equal(supplementalMarker('other', url, dir.path), undefined)
  assert.deepEqual(supplementalMarker('test', url, dir.path), {
    kind: 'manual-marker',
    file: path,
    input: path,
    url,
  })
})

test('completed puzzles and permanent destinations use their original atlas sprites', async () => {
  const { navigationPoints } = await readMapDataset()
  const urls: Record<string, string> = sources
  for (const [id, page, count] of [
    ['SP_IconMap_Play_122_UI', 2, 8],
    ['SP_IconMap_WYQ_10_UI', 2, 1],
    ['SP_IconMonsterHead_34034_UI', 4, 1],
    ['SP_IconMonsterHead_34035_UI', 4, 1],
    ['SP_IconMonsterHead_34036_UI', 4, 1],
  ] as const) {
    const points = navigationPoints.filter((p) => p.typeId === id)
    assert.equal(points.length, count, id)
    assert.ok(urls[id].endsWith('WorldMapIcon' + page + '_UIAtlas.png'), id)
    const icon = assets['echo-map/icons/navigation/' + id + '.webp'].url
    assert.ok(
      points.every((p) => p.iconUrl === icon),
      id,
    )
  }
})
