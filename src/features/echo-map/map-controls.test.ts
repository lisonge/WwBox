import assert from 'node:assert/strict'
import Cluster from 'ol/source/Cluster.js'
import Point from 'ol/geom/Point.js'
import Projection from 'ol/proj/Projection.js'
import type Feature from 'ol/Feature.js'
import { createPointLayers, mapFeaturesPointIds } from './map/point-layers.ts'
import { createRoutePlanInput } from './route/plan-input.ts'
import { floorTooltipLabel, shortFloorName } from './domain/game-text.ts'
import { test } from 'node:test'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import { selectMapDataset } from './domain/map-data.ts'
import { echoRegionGroups } from './domain/echo-regions.ts'
import { initialSession, parseSession, serializeSession, canvasScale } from './domain/session.ts'
import {
  visibleEchoes,
  visibleNavigation,
  currentSection,
  nearbyFloors,
  navigationOptions,
  regionDestination,
  visibleRoutes,
} from './domain/map-controls.ts'
import { isMapPointVisibleAtScale } from './map/point-visibility.ts'
import { createFloorCoverage, floorGroupsInViewport } from './domain/floor-coverage.ts'
import type { MapDisplayPoint, RoutePlanGroup } from './domain/types.ts'
import { markerZoomScale } from './map/marker-zoom.ts'
import { mapResolutionForZoom } from './map/map-scale.ts'
const d = await readMapDataset()
function mapPoints(data: typeof d, scope: typeof initialSession, ids: ReadonlySet<string>) {
  return { echoes: visibleEchoes(data, scope, ids), navigation: visibleNavigation(data, scope) }
}

const vault = d.states.find((s) => s.id === 902)!
test('daily rosters produce a single route stop for each settlement, linked to its teleport', () => {
  const data = selectMapDataset(d)
  const settlements = data.echoLocations.filter((p) => p.settlement)
  const nightmares = settlements.filter((p) => p.settlement?.kind === 'NightmareSpawnPoint')
  const ordinary = settlements.filter((p) => p.settlement?.kind === 'MonsterSettlement')
  assert.equal(nightmares.length, 5)
  for (const p of nightmares)
    assert.deepEqual(
      p.members.map((m) => m.count),
      [12, 12, 12],
    )
  assert.deepEqual(Object.fromEntries(ordinary.map((p) => [p.markId, p.settlement!.dailyLimit])), {
    'mark-7010': 24,
    'mark-7011': 48,
    'mark-7012': 48,
    'mark-7013': 41,
    'mark-7014': 48,
    'mark-7015': 48,
  })
  assert.equal(new Set(settlements.map((p) => p.markId)).size, 11)
  assert.equal(data.echoLocations.length, 4224)
  for (const p of settlements) {
    const mark = data.navigationPoints.find((m) => m.id === p.markId)!
    const ids = new Set(p.members.slice(0, 2).map((m) => m.echoId))
    const input = createRoutePlanInput(data, data.echoLocations, [mark], ids)
    const stops = input.points.filter((q) => q.id === p.id)
    assert.equal(stops.length, 1)
    assert.deepEqual(stops[0].coordinate, mark.gameCoordinate)
    assert.deepEqual(
      stops[0].members.map((m) => m.count),
      p.members.slice(0, 2).map((m) => m.count),
    )
    assert.deepEqual(input.startPoints[0].coordinate, mark.teleportCoordinate)
    assert.equal(
      p.members.reduce((n, m) => n + m.count, 0),
      p.settlement!.dailyLimit,
    )
  }
})

test('overview markers shrink continuously while close-up magnification stays capped', () => {
  const sizeAt = (zoom: number) => markerZoomScale(mapResolutionForZoom(zoom))
  assert.deepEqual([0, -1, -2, -3, -4, -5].map(sizeAt), [1, 0.75, 0.55, 0.45, 0.4, 0.4])
  assert.equal(sizeAt(-1.5), 0.65)
  assert.ok(Math.abs(sizeAt(1) - Math.SQRT2) < 1e-12)
  assert.equal(sizeAt(3), 2)
})

test('overview keeps echoes and teleports through zoom -3 and local points through -2', () => {
  const echo: MapDisplayPoint = { category: 'echo', location: d.echoLocations[0] }
  const teleport: MapDisplayPoint = {
    category: 'navigation',
    location: d.navigationPoints.find(
      (p) => p.mode === 'fast-travel' && p.pointType !== 'central-beacon',
    )!,
  }
  const local: MapDisplayPoint = {
    category: 'navigation',
    location: d.navigationPoints.find((p) => p.mode !== 'fast-travel')!,
  }
  const beacon: MapDisplayPoint = {
    category: 'navigation',
    location: d.navigationPoints.find((p) => p.pointType === 'central-beacon')!,
  }
  for (const point of [echo, teleport]) {
    assert.ok(isMapPointVisibleAtScale(point, 8))
    assert.ok(!isMapPointVisibleAtScale(point, 8.01))
  }
  assert.ok(isMapPointVisibleAtScale(local, 4))
  assert.ok(!isMapPointVisibleAtScale(local, 4.01))
  assert.ok(isMapPointVisibleAtScale(beacon, 16))
})

test('zoom clusters stay on a single floor, including overlapping positions and export', (t) => {
  const projection = new Projection({ code: 'test', units: 'pixels' })
  const extent = [-100, -100, 100, 100]
  const sample = d.echoLocations[0]
  const echoes = [null, '-1/1', '-2/1'].flatMap((levelId, i) =>
    [0, 8].map((x) => ({
      ...sample,
      id: i + '-' + x,
      stateId: 8,
      levelId,
      coordinate: { ...sample.coordinate, mapX: x, mapY: 0 },
    })),
  )
  for (const exportMode of [false, true]) {
    let moving = false
    const points = createPointLayers(() => moving, { pixelRatio: 1, exportMode })
    t.after(() => points.dispose())
    points.update({ levelId: null, echoes: { locations: echoes, definitions: d.echoes } })
    const sources = points.layers.flatMap((layer) => {
      const source = layer.getSource()
      return source instanceof Cluster ? [source] : []
    })
    const groups = () =>
      sources
        .flatMap((source) =>
          source
            .getFeatures()
            .map((feature) => mapFeaturesPointIds(feature.get('features') as Feature[]).sort()),
        )
        .sort()
    const grouped = [
      ['0-0', '0-8'],
      ['1-0', '1-8'],
      ['2-0', '2-8'],
    ]
    points.finishInteraction(extent, 2, projection)
    assert.deepEqual(groups(), grouped)
    moving = true
    for (const source of sources) source.loadFeatures(extent, 0.25, projection)
    assert.deepEqual(groups(), grouped)
    moving = false
    points.finishInteraction(extent, 0.25, projection, true)
    assert.deepEqual(
      groups(),
      echoes.map((p) => [p.id]),
    )
    points.finishInteraction(extent, 2, projection)
    assert.deepEqual(groups(), grouped)
    points.update({ levelId: '-1/1', echoes: { locations: echoes, definitions: d.echoes } })
    assert.deepEqual(groups(), grouped)
    const settlement = d.echoLocations.find((p) => p.settlement)!
    const atSamePosition = {
      ...settlement,
      stateId: 8,
      levelId: null,
      coordinate: echoes[0].coordinate,
    }
    points.update({
      levelId: null,
      echoes: { locations: [...echoes, atSamePosition], definitions: d.echoes },
    })
    points.finishInteraction(extent, 2, projection)
    assert.deepEqual(groups(), [...grouped, [settlement.id]])
  }
})

test('clusters use the centroid and 75% of the largest visible diamond on screen and in exports', (t) => {
  const projection = new Projection({ code: 'test', units: 'pixels' })
  const sample = d.echoLocations.find((p) => !p.settlement)!
  const c1 = { echoId: d.echoes.find((e) => e.cost === 1)!.id, count: 1 }
  const c3 = { echoId: d.echoes.find((e) => e.cost === 3)!.id, count: 1 }
  for (const exportMode of [false, true]) {
    const points = createPointLayers(undefined, { pixelRatio: 2, exportMode })
    t.after(() => points.dispose())
    function diameter(members: typeof sample.members, active?: Set<string>) {
      const locations = [
        [0, 0],
        [6, 0],
        [0, 6],
      ].map(([mapX, mapY], i) => ({
        ...sample,
        id: String(i),
        members: i === 1 ? members : [c1],
        coordinate: { ...sample.coordinate, mapX, mapY },
      }))
      points.update({
        levelId: null,
        echoes: { locations, definitions: d.echoes, activeIds: active },
      })
      points.finishInteraction([-100, -100, 100, 100], 2, projection)
      const clusters = points.layers.flatMap((layer) => {
        const source = layer.getSource()
        return source instanceof Cluster ? source.getFeatures() : []
      })
      assert.equal(clusters.length, 1)
      const center = clusters[0].getGeometry()
      assert.ok(center instanceof Point)
      assert.deepEqual(center.getCoordinates(), [2, 2])
      return clusters[0].get('clusterDiameter')
    }
    assert.equal(diameter([c1]), 21)
    assert.equal(diameter([c3]), 23.25)
    assert.equal(diameter([{ ...c1, count: 4 }]), 27)
    assert.equal(diameter([c1, c3]), 30)
    assert.equal(diameter([c1, c3], new Set([c1.echoId])), 21)
  }
})

test('zoom clustering uses 25% of the visible diamond contact distance', (t) => {
  const projection = new Projection({ code: 'test', units: 'pixels' })
  const extent = [-100, -100, 100, 100]
  const c1 = { echoId: d.echoes.find((e) => e.cost === 1)!.id, count: 1 }
  const c3 = { echoId: d.echoes.find((e) => e.cost === 3)!.id, count: 1 }
  const sample = d.echoLocations.find((p) => !p.settlement)!
  const points = createPointLayers(undefined, { pixelRatio: 2 })
  t.after(() => points.dispose())
  function groups(
    x: number,
    y: number,
    members = [c1],
    resolution = 1,
    active?: Set<string>,
    separate = false,
  ) {
    const pair = [
      [0, 0],
      [x, y],
    ].map(([mapX, mapY], i) => ({
      ...sample,
      id: String(i),
      members,
      coordinate: { ...sample.coordinate, mapX, mapY },
    }))
    points.update({
      levelId: null,
      echoes: { locations: pair, definitions: d.echoes, activeIds: active },
    })
    points.finishInteraction(extent, resolution, projection, separate)
    return points.layers.reduce((sum, layer) => {
      const source = layer.getSource()
      return sum + (source instanceof Cluster ? source.getFeatures().length : 0)
    }, 0)
  }
  assert.equal(groups(7, 0), 1)
  assert.equal(groups(7.1, 0), 2)
  assert.equal(groups(15.4, 0, [c1], 4), 1)
  assert.equal(groups(15.5, 0, [c1], 4), 2)
  assert.equal(groups(3, -4), 1)
  assert.equal(groups(4, -4), 2)
  assert.equal(groups(7.75, 0, [c3]), 1)
  assert.equal(groups(7.8, 0, [c3]), 2)
  assert.equal(groups(10, 0, [c1, c3]), 1)
  assert.equal(groups(10.1, 0, [c1, c3]), 2)
  assert.equal(groups(10, 0, [c1, c3], 1, new Set([c1.echoId])), 2)
  assert.equal(groups(4.9, 0, [c1], 0.5), 1)
  assert.equal(groups(5, 0, [c1], 0.5), 2)
  assert.equal(groups(7, 0, [c1, c3], 0.5), 1)
  assert.equal(groups(7.1, 0, [c1, c3], 0.5), 2)
  assert.equal(groups(0, 0, [c1], 0.125, undefined, true), 2)
})

test('both kinds of permanent marks are independent of the selected C1/C3 locations', () => {
  const map = selectMapDataset(d)
  const scope = { ...initialSession, stateId: 905, hideLocal: false }
  const base = mapPoints(map, scope, new Set())
  assert.deepEqual(base.echoes, [])
  assert.ok(base.navigation.some((p) => p.mode === 'fast-travel'))
  assert.ok(base.navigation.some((p) => p.mode !== 'fast-travel'))
  const nest = map.echoLocations.find((p) => p.markId === 'mark-7001')!
  const selected = new Set([nest.members[0].echoId])
  const result = mapPoints(map, scope, selected)
  assert.deepEqual(result.navigation, base.navigation)
  assert.deepEqual(result.echoes, [nest])
  const fast = mapPoints(map, { ...initialSession, stateId: 905 }, selected)
  assert.deepEqual(
    fast.navigation,
    base.navigation.filter((p) => p.teleportCoordinate),
  )
  assert.deepEqual(fast.echoes, result.echoes)
})
test('Echo destinations count shared locations once across floors and split independent maps', () => {
  const data = selectMapDataset(d)
  const ids = data.echoes.map((e) => e.id)
  const regions = echoRegionGroups(data, ids).flatMap((group) => group.entries)
  assert.equal(
    regions.reduce((sum, r) => sum + r.count, 0),
    data.echoLocations.length,
  )
  assert.equal(new Set(regions.map((r) => r.id)).size, regions.length)
  const vaultRegion = regions.find((r) => r.stateId === vault.id)!
  const points = data.echoLocations.filter((p) => p.stateId === vault.id)
  assert.ok(new Set(points.map((p) => p.levelId)).size > 1)
  assert.equal(vaultRegion.name, vault.name)
  assert.equal(vaultRegion.count, points.length)
  const xs = points.map((p) => p.coordinate.mapX)
  const ys = points.map((p) => p.coordinate.mapY)
  assert.deepEqual(vaultRegion.extent, [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ])
  assert.deepEqual(echoRegionGroups(data, []), [])
  assert.deepEqual(echoRegionGroups({ ...data, mapNavigation: [] }, ids), [])
})

test('each leaf targets its map coordinates without overriding the current zoom', () => {
  const menu = navigationOptions(d)
  const leaves = menu.flatMap((item) => item.children.flatMap((group) => group.children ?? [group]))
  const regions = d.regionLabels.filter((r) => r.level === 2)
  assert.equal(leaves.length, 59)
  assert.equal(leaves.length, regions.length)
  assert.equal(menu[0].label, '新联邦')
  assert.deepEqual(
    menu.map((c) => c.children.map((g) => g.children?.length ?? 1).reduce((a, b) => a + b, 0)),
    [7, 16, 3, 15, 18],
  )
  const mengzhou = menu
    .find((c) => c.value === 'country-1')!
    .children.find((g) => g.value === '1-8')!
  assert.deepEqual(
    mengzhou.children!.map((r) => r.label),
    ['玄方城', '方擎西峰', '落渊南丘', '玄幽东岳', '梦枢天罗'],
  )
  for (const region of regions) {
    const leaf = leaves.find((l) => l.value === '@' + region.id)!
    const target = regionDestination(d, leaf.value, initialSession)!
    assert.equal(target.stateId, region.stateId)
    assert.deepEqual(target.focus, { center: [region.coordinate.mapX, region.coordinate.mapY] })
    assert.ok(
      isMapPointVisibleAtScale({ category: 'region-name', location: region }, 4),
      region.name,
    )
  }
  const places = d.regionLabels.filter((r) => r.level === 3)
  assert.equal(places.length, 236)
  for (const place of places) {
    assert.equal(regionDestination(d, '@' + place.id, initialSession), undefined)
    assert.ok(isMapPointVisibleAtScale({ category: 'region-name', location: place }, 2))
  }
  const section = currentSection(d, vault)!
  assert.ok(section.path.length)
  assert.equal(menu.find((c) => c.value === section.path[0])?.label, '黎那汐塔')
  const gravity = { ...initialSession, stateId: 903, gravity: 2 as const }
  assert.equal(
    regionDestination(d, '@' + regions.find((l) => l.stateId === 903)!.id, gravity)?.gravity,
    2,
  )
  const destination = regions.find((l) => l.stateId === 902)!
  assert.equal(regionDestination(d, '@' + destination.id, gravity)?.gravity, 1)
  assert.equal(regionDestination(d, '902', gravity), undefined)
  assert.deepEqual(new Set(regions.map((r) => r.stateId)), new Set(d.states.map((s) => s.id)))
})
test('all zoom levels retain coverage, selected and requested groups in source order', () => {
  const coverage = createFloorCoverage(vault)
  const ids = vault.layeredMaps.map((g) => g.id)
  assert.deepEqual(floorGroupsInViewport(coverage, vault.tileExtent.extent), ids)
  assert.deepEqual(floorGroupsInViewport(coverage, [0, 0, 0, 0]), [])
  assert.deepEqual(
    nearbyFloors(
      vault,
      [ids[2]],
      vault.layeredMaps[3].floors[0].id,
      vault.layeredMaps[0].floors[0].id,
    ).map((g) => g.id),
    [ids[0], ids[2], ids[3]],
  )
  assert.deepEqual(nearbyFloors(vault, [], null), [])
})
test('hiding other floors only limits echoes to the base map and the selected floor', () => {
  const ids = new Set(d.echoes.map((e) => e.id))
  const scope = { ...initialSession, stateId: 8, hideLocal: false, hideOtherFloorEchoes: true }
  const all = d.echoLocations.filter((p) => p.stateId === scope.stateId)
  const base = all.filter((p) => p.levelId === null)
  const selected = all.filter((p) => p.levelId === null || p.levelId === '-1/1')
  assert.ok(base.length > 0 && base.length < selected.length && selected.length < all.length)
  for (const levelId of [null, '-1/1']) {
    const current = { ...scope, levelId }
    const filtered = mapPoints(d, current, ids)
    const unfiltered = mapPoints(d, { ...current, hideOtherFloorEchoes: false }, ids)
    assert.deepEqual(filtered.echoes, levelId === null ? base : selected)
    assert.deepEqual(unfiltered.echoes, all)
    assert.deepEqual(filtered.navigation, unfiltered.navigation)
    assert.ok(filtered.navigation.some((p) => p.levelId && p.levelId !== levelId))
    assert.deepEqual(mapPoints(d, { ...current, hideLocal: true }, ids).echoes, filtered.echoes)
  }
})

test('navigation spans floors while echoes and planned routes keep their floor scope', () => {
  const scope = {
    ...initialSession,
    stateId: 902,
    levelId: '-1/14',
    hideLocal: false,
    hideOtherFloorEchoes: true,
  }
  const ids = new Set(d.echoes.map((e) => e.id))
  const points = mapPoints(d, scope, ids)
  assert.deepEqual(
    points.navigation,
    d.navigationPoints.filter((p) => p.stateId === 902),
  )
  assert.ok(points.navigation.some((p) => p.levelId && p.levelId !== scope.levelId))
  assert.ok(points.echoes.every((p) => !p.levelId || p.levelId === scope.levelId))
  assert.ok(
    mapPoints(d, { ...scope, hideLocal: true }, ids).navigation.every(
      (p) => p.mode === 'fast-travel',
    ),
  )
  const group = (
    stateId: number,
    levelId: string | null,
    gravityType: 1 | 2 = 1,
  ): RoutePlanGroup => ({
    stateId,
    levelId,
    gravityType,
    id: 'g',
    mapName: '',
    label: '',
    echoCount: 0,
    route: {
      points: [],
      startPointId: `${stateId}:${levelId}:${gravityType}`,
      algorithm: 'exact',
      totalCost: 0,
    },
  })
  const groups = [
    group(902, null),
    group(902, scope.levelId),
    group(902, '-1/16'),
    group(902, null, 2),
    group(8, null),
  ]
  const plan = { groups, totalPoints: 0, totalCost: 0 }
  const base = { ...scope, levelId: null }
  assert.deepEqual(visibleRoutes(plan, scope), [groups[1].route])
  assert.deepEqual(visibleRoutes(plan, { ...scope, hideOtherFloorEchoes: false }), [
    groups[1].route,
  ])
  assert.deepEqual(visibleRoutes(plan, base), [groups[0].route])
  assert.deepEqual(
    visibleRoutes(plan, { ...base, hideOtherFloorEchoes: false }),
    groups.slice(0, 3).map((g) => g.route),
  )
  assert.equal(groups.length, 5)
})
test('all floors and fast travel only are the defaults and both switches persist independently', () => {
  assert.equal(initialSession.hideLocal, true)
  assert.equal(initialSession.hideOtherFloorEchoes, false)
  for (const hideLocal of [true, false]) {
    for (const hideOtherFloorEchoes of [true, false]) {
      const session = { ...initialSession, hideLocal, hideOtherFloorEchoes }
      const saved = serializeSession(session)
      assert.deepEqual(parseSession(saved, d), session)
      assert.deepEqual(parseSession('?share=1&' + saved, d), session)
    }
  }
})

test('canvas, floor layout and independent panels survive sharing without altering logical zoom', () => {
  const s = {
    ...initialSession,
    stateId: 902,
    levelId: '-1/14',
    scale: 65,
    floorList: true,
    collapsed: true,
    sheetOpen: true,
    viewport: { center: [1, 2] as [number, number], zoom: -2 },
  }
  assert.deepEqual(parseSession(serializeSession(s), d), s)
  assert.equal(new URLSearchParams(serializeSession(s)).has('tab'), false)
  assert.equal(serializeSession(initialSession), '')
  assert.deepEqual([12, 97, 105, 200, NaN].map(canvasScale), [50, 95, 105, 150, 100])
})
test('floor labels drop repeated prefixes and suffixes, preserving an identical name', () => {
  for (const [group, name, expected, hint] of [
    ['天槎空间站', '封锁舱段·天槎空间站', '封锁舱段', '天槎空间站 · 封锁舱段'],
    ['天槎空间站', '实验舱段一区 · 天槎空间站', '实验舱段一区', '天槎空间站 · 实验舱段一区'],
    ['叩天关', '叩天关·上层', '上层', '叩天关 · 上层'],
    [' 叩天关 ', ' 叩天关 · 上层 ', '上层', '叩天关 · 上层'],
    ['叩天关', '叩天关', '叩天关', '叩天关'],
    ['声骸藏区', '声骸藏区1楼', '1楼', '声骸藏区 · 1楼'],
    ['石龙寝', '石龙寝上层', '上层', '石龙寝 · 上层'],
    ['星炬学院', '文献中心·休憩区', '文献中心·休憩区', '星炬学院 · 文献中心·休憩区'],
    ['幽锁层', '雾隐枢', '雾隐枢', '幽锁层 · 雾隐枢'],
    ['天槎空间站', '旧·天槎空间站·入口', '旧·天槎空间站·入口', '天槎空间站 · 旧·天槎空间站·入口'],
    ['天槎空间站', '天槎·入口', '天槎·入口', '天槎空间站 · 天槎·入口'],
    ['', '未知分层', '未知分层', '未知分层'],
  ]) {
    assert.equal(shortFloorName(group, name), expected)
    assert.equal(floorTooltipLabel(group, name), hint)
  }
})
