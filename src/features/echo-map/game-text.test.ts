import { assets } from '#root/scripts/echo-map/lib/images.ts'

import { sessionSchema, initialSession } from './domain/session.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { appLanguages } from '#src/i18n/resources.ts'
import { imageCdnRoot } from '#src/lib/image-cdn.ts'
import bindings from '#root/data/echo-map/source/map-text-ids.json' with { type: 'json' }
import catalog from '#root/data/echo-map/source/game-text.json' with { type: 'json' }
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import { selectMapDataset } from './domain/map-data.ts'
import { localizeMap, shortFloorName } from './domain/game-text.ts'

const source = await readMapDataset()
const weekly = source.navigationPoints.filter((p) => p.pointType === 'weekly-boss')

test('switching CDN includes corrected tiles, floors, gravity and icons and is reversible', () => {
  const chinese = localizeMap(source, 'zh-CN')
  const international = localizeMap(chinese, 'zh-TW')
  const english = localizeMap(international, 'en')
  const restored = localizeMap(english, 'zh-CN')
  const icons = (data: typeof source) =>
    [...data.echoes, ...data.sonatas, ...data.navigationPoints].map((row) => row.iconUrl)
  assert.equal(english.source, international.source)
  assert.ok(english.source.tileUrls['8/8_-1_0.png'])
  for (const url of Object.values(english.source.tileUrls)) {
    assert.ok(url.startsWith(imageCdnRoot + 'tiles/') && url.endsWith('.webp'))
  }
  for (const url of icons(english).filter(Boolean)) {
    assert.ok(url.startsWith(imageCdnRoot + 'icons/') && url.endsWith('.webp'))
  }
  assert.deepEqual(restored.source.tileUrls, source.source.tileUrls)
  assert.deepEqual(icons(restored), icons(source))
})

test('localized floor groups keep their own titles and distinct labels across language changes', () => {
  let data = source
  for (const language of [...appLanguages, 'zh-CN'] as const) {
    data = localizeMap(data, language)
    const layers = data.states.flatMap((s) => s.layeredMaps)
    const labels = (id: string) => {
      const layer = layers.find((l) => l.id === id)!
      return [layer.name, ...layer.floors.map((f) => shortFloorName(layer.name, f.name))]
    }
    for (const layer of layers) {
      const [, ...names] = labels(layer.id)
      assert.equal(new Set(names).size, names.length, language + '/' + layer.id)
      assert.ok(
        names.every((n) => n && !/^[-·:・]/u.test(n)),
        language + '/' + layer.id,
      )
    }
    if (language === 'zh-CN') {
      assert.deepEqual(labels('1'), ['叩天关', '上层', '中层', '下层'])
      assert.deepEqual(labels('2'), ['环木阙', '上层', '中层', '下层'])
      assert.deepEqual(labels('3'), ['眠龙庭', '上层', '下层'])
      assert.equal(labels('18')[0], '秘藏之地')
      assert.equal(labels('30')[0], '星炬学院')
      assert.deepEqual(labels('20'), ['石龙寝', '上层', '下层'])
      assert.deepEqual(labels('63'), ['沉凄渡', '上层', '下层'])
      assert.deepEqual(labels('64'), ['朔寒窟', '上层', '下层'])
      assert.deepEqual(labels('78'), [
        '奥瑞亚海域',
        '表层区域',
        '中层区域',
        '全景区域',
        '底层区域',
        '深渊区域',
      ])
    }
    if (language === 'en')
      assert.deepEqual(labels('1'), [
        "Truthseeker's Pass",
        'Upper Tier',
        'Middle Tier',
        'Lower Tier',
      ])
    if (language === 'fr') assert.deepEqual(labels('1'), ['Passage veritas', 'I', 'II', 'III'])
  }
})

test('every game ID resolves in every app language', async () => {
  assert.deepEqual(catalog.languages, appLanguages)
  for (const [id, row] of Object.entries(catalog.texts)) {
    assert.equal(row.length, appLanguages.length, id)
    for (const value of row) assert.ok(value.trim() && !/[<>]/u.test(value), id)
  }
  function check(kind: string, rows: { id: string | number }[]) {
    const index: Record<string, string> = bindings.index
    for (const { id } of rows)
      assert.ok(Object.hasOwn(catalog.texts, index[kind + ':' + id]), kind + ':' + id)
  }
  for (const row of [...source.echoes, ...source.sonatas])
    assert.ok(Object.hasOwn(catalog.texts, row.textId))
  check('state', source.states)
  for (const row of [
    ...source.navigationPoints,
    ...source.regionLabels,
    ...source.mapNavigation,
    ...source.mapNavigation.flatMap((c) => c.groups),
  ])
    assert.ok(Object.hasOwn(catalog.texts, row.textId), row.textId)
  const layers = source.states.flatMap((s) => s.layeredMaps)
  check('layer', layers)
  check(
    'floor',
    layers.flatMap((l) => l.floors),
  )
})

test('game names take precedence over map labels and change without replacing geometry', () => {
  const zh = localizeMap(source, 'zh-CN')
  assert.equal(zh.states.find((s) => s.id === 906)?.name, '拉海洛')
  assert.ok(zh.echoes.some((e) => e.name === '巡霄枪卫'))
  assert.ok(zh.regionLabels.some((r) => r.name === '金库内未知区域'))
  const floors = new Map(
    zh.states.flatMap((s) =>
      s.layeredMaps.flatMap((l) => l.floors.map((f) => [f.id, f.name] as const)),
    ),
  )
  assert.equal(floors.get('-1/45'), '永冻遗航')
  assert.equal(floors.get('-1/46'), '观测廊道')
  const en = localizeMap(zh, 'en')
  assert.equal(en.echoes.find((e) => e.id === '390077033')?.name, 'Havoc Dreadmane')
  assert.equal(en.echoLocations[0].gameCoordinate, source.echoLocations[0].gameCoordinate)
  assert.equal(en.states.find((s) => s.id === 8)?.name, 'SOL3 Continent')
  assert.equal(localizeMap(en, 'ja').echoes.find((e) => e.id === '390077033')?.name, '闇鬣狼')
})

test('Echo and Sonata IDs and memberships match the game configuration', () => {
  assert.equal(source.echoes.length, 254)
  assert.equal(source.sonatas.length, 39)
  assert.equal(weekly.length, 12)
  assert.equal(weekly.find((e) => e.id === 'mark-5048')?.typeName, '划定时代之锚')
  assert.equal(source.echoes.filter((e) => e.parentId).length, 45)
  assert.equal(source.echoes.find((e) => e.id === '6010234')?.parentId, '6000234')
  assert.deepEqual(source.echoes.find((e) => e.id === '6010058')?.sonataIds, ['6'])
  assert.deepEqual(source.echoes.find((e) => e.id === '6000058')?.sonataIds, ['5'])
  assert.ok(source.sonatas.find((s) => s.id === '3')!.c4EchoIds.includes('390080003'))
  const wolf = source.echoes.find((e) => e.id === '390077033')!
  assert.equal(wolf.name, '暗鬃狼')
  assert.equal(wolf.cost, 3)
  assert.deepEqual(wolf.sonataIds, ['2', '6'])
  const doll = source.echoes.find((e) => e.id === '6000081')!
  assert.deepEqual(doll.sonataIds, ['12', '10'])
  assert.ok(!source.sonatas.find((s) => s.id === '3')!.c3EchoIds.includes(doll.id))
  const selection = { echoes: ['390077033'], sonatas: ['2'] }
  assert.deepEqual(sessionSchema(source).parse(selection), { ...initialSession, ...selection })
})

test('the map only targets C1/C3 Sonata members, keeping weekly navigation and precise positions', () => {
  const map = selectMapDataset(source)
  const ids = new Set(map.sonatas.flatMap((s) => [...s.c1EchoIds, ...s.c3EchoIds]))
  assert.equal(map.sonatas.length, 38)
  assert.equal(map.echoes.length, 163)
  assert.ok(
    map.sonatas.every((s) => !s.c4EchoIds.length && (s.c1EchoIds.length || s.c3EchoIds.length)),
  )
  assert.deepEqual(new Set(map.echoLocations.flatMap((p) => p.members.map((m) => m.echoId))), ids)
  assert.deepEqual(new Set(map.echoes.map((e) => e.id)), ids)
  assert.ok(map.echoes.every((e) => e.cost === 1 || e.cost === 3))
  assert.ok(
    map.echoLocations.every((p) => p.members.length && p.members.every((m) => ids.has(m.echoId))),
  )
  assert.equal(map.navigationPoints, source.navigationPoints)
  assert.equal(
    map.echoLocations[0].gameCoordinate,
    source.echoLocations.find((p) => p.id === map.echoLocations[0].id)!.gameCoordinate,
  )
  const session = sessionSchema(map).parse({
    costs: [4, 3],
    echoes: ['6000245', '390077033'],
    sonatas: ['32', '2'],
  })
  assert.deepEqual(session, {
    ...initialSession,
    echoes: ['390077033'],
    sonatas: ['2'],
    costs: [3],
  })
  const variants = source.echoes.filter((e) => e.parentId && e.cost !== 4)
  assert.deepEqual(
    map.echoes.filter((e) => e.parentId).map((e) => e.id),
    ['391070076'],
  )
  const selected = sessionSchema(map).parse({ echoes: variants.map((e) => e.id) })
  assert.deepEqual(selected.echoes, ['391070076'])
  const en = localizeMap(map, 'en')
  for (const point of weekly) {
    const translated = en.navigationPoints.find((p) => p.id === point.id)!
    assert.equal(
      translated.iconUrl,
      imageCdnRoot +
        'icons/' +
        point.iconUrl
          .split('/')
          .at(-1)!
          .replace(/\.png$/, '.webp'),
    )
    assert.ok(translated.typeName)
  }
})
test('only daily C1/C3 spawns and permanent navigation remain after world completion', () => {
  const covered = new Set(source.echoLocations.flatMap((p) => p.members.map((m) => m.echoId)))
  for (const echo of source.echoes.filter((e) => !e.parentId && e.cost !== 4))
    assert.ok(covered.has(echo.id), echo.name)
  assert.ok(source.echoes.every((e) => e.cost !== 4 || !covered.has(e.id)))
  assert.ok(source.echoLocations.every((p) => !p.markId || p.settlement))
  const entities = source.echoLocations.flatMap((p) =>
    p.entityIds.map((id) => p.stateId + '/' + id),
  )
  assert.equal(entities.length, 10838)
  assert.equal(new Set(entities).size, entities.length)
  for (const id of [151903426, 151903598, 151903605, 151903696, 151903707, 151903720])
    assert.ok(!entities.includes('8/' + id))
  // Two subgroups of the same settlement must never survive as wild targets.
  for (const id of [691700123, 691700128, 691700146, 691700166])
    assert.ok(!entities.includes('906/' + id))
  // A disabled personal schedule can be supplied by a daily trigger, group or play.
  for (const id of [111000234, 123800011, 106800042, 135900922, 147900709])
    assert.ok(entities.includes('8/' + id))
  // This treasure encounter gained a daily schedule in 4.0.10.
  const guards = source.echoLocations.find((p) => p.id === 'spawn-8-273750781')
  assert.deepEqual(guards?.members, [
    { echoId: '6000234', count: 1 },
    { echoId: '6000226', count: 2 },
  ])
  // Unowned disabled spawns, pre-quest groups and non-refreshing plays are excluded.
  for (const id of [
    102001895, 111900424, 147901213, 147000046, 147902330, 135002189, 151901909, 136900161,
  ])
    assert.ok(!entities.includes('8/' + id))
  // Three temporary groups end with step 26 of quest 899000001.
  for (const id of [
    157900977, 157900978, 157900979, 157900980, 157900981, 157900982, 157900983, 157900987,
    157900988, 157900989, 157900994,
  ])
    assert.ok(!entities.includes('8/' + id))
  // These two encounters overlap. Only the daily roster should survive grouping.
  for (const id of [150750526, 150750527, 150750529, 150750532, 150750553, 150750554])
    assert.ok(!entities.includes('8/' + id))
  const daily = source.echoLocations.find((p) => p.stateId === 8 && p.entityIds.includes(150750531))
  assert.deepEqual(
    daily?.entityIds,
    [150750528, 150750530, 150750531, 150750533, 150750555, 150750556],
  )
  const camp = source.echoLocations.find((p) => p.stateId === 8 && p.entityIds.includes(301750008))
  assert.deepEqual(camp?.members, [
    { echoId: '6000230', count: 1 },
    { echoId: '6000227', count: 3 },
  ])
  assert.equal(source.navigationPoints.length, 1588)
  assert.equal(source.navigationPoints.filter((p) => p.teleportCoordinate).length, 900)
  const marks = new Set(source.navigationPoints.map((p) => p.id))
  for (const id of [301203, 302001, 300918, 380047, 5048, 7001, 7015])
    assert.ok(marks.has('mark-' + id))
  for (const id of [3241101, 342001, 10000, 380018, 160022, 380071, 142041, 341017, 341018, 341019])
    assert.ok(!marks.has('mark-' + id))
  for (const id of [
    151001, 151002, 151003, 150013, 341007, 160001, 157004, 380035, 380070, 380072, 3540001, 301205,
    4050501, 381001,
  ])
    assert.ok(
      source.navigationPoints.find((p) => p.id === 'mark-' + id)?.teleportCoordinate,
      String(id),
    )
  for (const id of [301204, 380033, 1220011, 380105, 380106, 3240002, 3240007, 10007, 160025])
    assert.ok(!marks.has('mark-' + id), String(id))
  const types = new Map(source.navigationPoints.map((p) => [p.id, p.pointType]))
  assert.equal(types.get('mark-3520003'), 'central-beacon')
  assert.equal(types.get('mark-5043'), 'normal-boss')
  for (const p of source.echoLocations.filter((p) => p.settlement))
    assert.equal(types.get(p.markId!), 'landmark')
  assert.ok(marks.has('mark-4041000'))
  assert.ok(marks.has('mark-4050110'))
  assert.ok(!source.connectors.some((c) => c.id === 'mark-4050110'))
  assert.ok(source.navigationPoints.some((p) => p.gravityType === 2))
  for (const id of [166750623, 166750624]) assert.ok(!entities.includes('903/' + id))
  assert.ok(source.echoLocations.some((p) => p.members.length > 1))
  const zh = localizeMap(source, 'zh-CN'),
    en = localizeMap(zh, 'en')
  assert.notEqual(zh.navigationPoints[0].typeName, en.navigationPoints[0].typeName)
  assert.deepEqual(
    zh.navigationPoints.map((p) => p.id),
    en.navigationPoints.map((p) => p.id),
  )
  assert.ok(source.connectors.some((c) => c.toLevelId === null))
})
test('completed entrances retain their real teleport destinations', () => {
  for (const [typeId, count] of [
    ['SP_IconMap_Play_19_UI', 38],
    ['SP_IconMap_WYQ_06_UI', 7],
    ['SP_IconMap_Play_111_UI', 10],
    ['SP_IconMap_ActivityInfrastructure33_UI', 1],
  ] as const) {
    const entries = source.navigationPoints.filter(
      (p) => p.typeId === typeId && p.mode === 'fast-travel',
    )
    assert.equal(entries.length, count, typeId)
    for (const point of entries) {
      assert.equal(point.mode, 'fast-travel', point.id)
      assert.ok(point.teleportCoordinate, point.id)
    }
  }
})
test('catalog and weekly boss icons use the published image for their game ID', () => {
  function check(kind: string, id: string, url: string) {
    assert.equal(url, assets['echo-map/icons/' + kind + '/' + id + '.webp'].url)
  }
  for (const row of source.echoes) check('echo', row.id, row.iconUrl)
  for (const row of source.sonatas) check('sonata', row.id, row.iconUrl)
  for (const row of weekly) check('navigation', row.typeId, row.iconUrl)
})
