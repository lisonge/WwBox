import { mapTileOverrides } from '#src/features/echo-map/data/official-asset-urls.ts'
import {
  gameIconUrlSchema,
  mapTileOverridesSchema,
  webpUrlSchema,
} from '#src/features/echo-map/domain/schema.ts'
import assert from 'node:assert/strict'
import { readMapDataset } from './lib/map-data.ts'
import { officialTilePaths } from './lib/map/tiles.ts'
import { readTileUrls } from './lib/tile-urls.ts'
import { assets } from './lib/images.ts'
import { gameRevision } from './lib/game-source.ts'
import { pointRegionResolver } from '#src/features/echo-map/domain/point-region.ts'
import texts from '#root/data/echo-map/source/game-text.json' with { type: 'json' }
import { appLanguages } from '#src/i18n/resources.ts'
import { gameToMapCoordinate } from '#src/features/echo-map/domain/projection.ts'
import bindings from '#root/data/echo-map/source/map-text-ids.json' with { type: 'json' }
export const dataset = await readMapDataset()
assert.equal(dataset.source.gameRevision, gameRevision)
assert.deepEqual(texts.languages, appLanguages)
const {
  states,
  echoes,
  sonatas,
  navigationPoints,
  echoLocations,
  regionLabels,
  mapNavigation,
  connectors,
} = dataset
const published = new Set<string>()
const tileUrls = await readTileUrls()
const publishedTiles = new Set(Object.values(tileUrls))
for (const path of officialTilePaths(states)) {
  assert.ok(
    publishedTiles.has(dataset.source.tileUrls[path]),
    `Missing tile ${path}. Run pnpm map:tiles.`,
  )
}
for (const [path, { sha256, url }] of Object.entries(assets)) {
  assert.match(sha256, /^[a-f0-9]{64}$/)
  if (path.startsWith('echo-map/tiles/')) assert.equal(tileUrls[sha256], url, path)
  else if (path.startsWith('echo-map/icons/echo/') || path.startsWith('item-icons/'))
    published.add(webpUrlSchema.parse(url))
  else published.add(gameIconUrlSchema.parse(url))
}
for (const [id, entry] of Object.entries(mapTileOverridesSchema.parse(mapTileOverrides))) {
  assert.ok(
    states.some((s) => s.tileIds.includes(id)),
    id,
  )
  assert.equal(entry.url, assets['echo-map/tiles/' + id + '.webp']?.url, id)
}
const ids = new Set<string>(),
  members = new Set(echoes.map((e) => e.id))
const checked = new Set<string>()
function icon(url: string) {
  if (!url || checked.has(url)) return
  assert.ok(published.has(url), url)
  checked.add(url)
}
for (const row of [
  ...echoes,
  ...sonatas,
  ...navigationPoints,
  ...regionLabels,
  ...mapNavigation,
  ...mapNavigation.flatMap((c) => c.groups),
]) {
  assert.ok(Object.hasOwn(texts.texts, row.textId), row.textId)
  if ('iconUrl' in row) icon(row.iconUrl)
}
for (const key of Object.values(bindings.index)) assert.ok(Object.hasOwn(texts.texts, key), key)
for (const [key, words] of Object.entries(texts.texts))
  assert.ok(words.length === appLanguages.length && words.every((w) => w.trim()), key)
pointRegionResolver(dataset)
const floors = new Map(
  states.map((s) => [
    s.id,
    new Set<string | null>([null, ...s.layeredMaps.flatMap((g) => g.floors.map((f) => f.id))]),
  ]),
)
for (const p of [...echoLocations, ...navigationPoints]) {
  assert.ok(!ids.has(p.id), p.id)
  ids.add(p.id)
  assert.ok(floors.get(p.stateId)?.has(p.levelId), p.id)
  assert.deepEqual(
    [p.coordinate.mapX, p.coordinate.mapY],
    gameToMapCoordinate(p.gameCoordinate.x, p.gameCoordinate.y),
  )
  if ('members' in p) {
    assert.ok(
      p.members.every((m) => members.has(m.echoId)),
      p.id,
    )
    if (p.settlement) {
      assert.ok(
        p.markId && navigationPoints.some((m) => m.id === p.markId && m.teleportCoordinate),
        p.id,
      )
      assert.equal(new Set(p.members.map((m) => m.echoId)).size, p.members.length, p.id)
      assert.equal(
        p.members.reduce((sum, m) => sum + m.count, 0),
        p.settlement.dailyLimit,
        p.id,
      )
    }
    if (p.markId) {
      const mark = navigationPoints.find((m) => m.id === p.markId)
      assert.ok(mark && mark.stateId === p.stateId && !p.entityIds.length, p.id)
      assert.deepEqual(p.gameCoordinate, mark.gameCoordinate, p.id)
    } else
      assert.equal(
        p.members.reduce((n, m) => n + m.count, 0),
        p.entityIds.length,
        p.id,
      )
  }
}
for (const c of connectors) {
  const state = floors.get(c.stateId)
  assert.ok(
    ids.has(c.id) &&
      state?.has(c.fromLevelId) &&
      state.has(c.toLevelId) &&
      c.fromLevelId !== c.toLevelId,
    c.id,
  )
}
console.log(
  'Validated game map:',
  echoLocations.length,
  'Echo groups,',
  navigationPoints.length,
  'markers,',
  connectors.length,
  'floor connections,',
  checked.size,
  'icons',
)
