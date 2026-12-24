import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRouteLegs, hitTestRoute, routeLegDebugData } from './route/route-legs.ts'
import { routeCrossings } from './route/route-crossings.ts'
import { gameToMapCoordinate } from './domain/projection.ts'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import { localizeMap } from './domain/game-text.ts'
import { relabelRoute } from './route/route-labels.ts'
import i18n from '#src/i18n/index.ts'
import { translations } from '#src/i18n/resources.ts'
import type { RoutePoint, RouteResult } from './domain/types.ts'

function point(id: string, x: number, stateId = 8): RoutePoint {
  return {
    id,
    name: id,
    echoId: null,
    stateId,
    levelId: null,
    coordinate: { x, y: 0, z: 0 },
    mapCoordinate: gameToMapCoordinate(x, 0),
  }
}
function route(points: RouteResult['points']): RouteResult {
  return { points, algorithm: 'exact', totalCost: 0, startPointId: null }
}
test('bridges use interpolated height and exclude shared targets and other floors', () => {
  function at(id: string, x: number, y: number, z: number): RoutePoint {
    return { ...point(id, x), coordinate: { x, y, z }, mapCoordinate: gameToMapCoordinate(x, y) }
  }
  const a = at('a', 0, 10, 0)
  const b = at('b', 100, 10, 100)
  const c = at('c', 80, -50, 70)
  const d = at('d', 80, 50, 70)
  const other = [c, d].map((p) => ({ ...p, levelId: 'other' }))
  const { legs } = buildRouteLegs([route([a, b, { ...d, teleportFrom: c }]), route(other)])
  const hits = routeCrossings(legs)
  const coordinate = gameToMapCoordinate(80, 10)
  assert.equal(hits.size, 2)
  assert.deepEqual(hits.get(legs[0]), [{ coordinate, over: true }])
  assert.deepEqual(hits.get(legs[1]), [{ coordinate, over: false }])
  assert.equal(routeCrossings(buildRouteLegs([route([a, b, c])]).legs).size, 0)
})
test('a teleport breaks the previous walk and keeps the arrival marker', () => {
  const arrival = { ...point('beacon', 100), isTeleportArrival: true as const }
  const geometry = buildRouteLegs([
    route([
      point('first', 0),
      { ...point('second', 110), teleportFrom: arrival },
      point('third', 120),
    ]),
    route([point('isolated', 250)]),
  ])
  assert.deepEqual(
    geometry.legs.map((l) => [l.from.id, l.to.id]),
    [
      ['beacon', 'second'],
      ['second', 'third'],
    ],
  )
  assert.deepEqual(geometry.teleportArrivals, [arrival])
  assert.deepEqual(geometry.legs[0].from.mapCoordinate, arrival.mapCoordinate)
  assert.equal(hitTestRoute(geometry, gameToMapCoordinate(200, 0), 1), null)
  assert.equal(hitTestRoute(geometry, gameToMapCoordinate(55, 0), 1), null)
  const leg = hitTestRoute(geometry, gameToMapCoordinate(105, 0), 1)
  assert.equal(leg?.type, 'teleport')
  assert.equal(routeLegDebugData(leg!).leg.previousTargetXyzDistance, 110)
  assert.equal(hitTestRoute(geometry, gameToMapCoordinate(115, 5), 0.5), null)
  assert.equal(hitTestRoute(geometry, gameToMapCoordinate(115, 5), 1)?.type, 'walk')
})
test('a wrapping map draws two walks with a separate, zero-cost boundary link', () => {
  const geometry = buildRouteLegs([route([point('west', -690, 912), point('east', 685, 912)])])
  assert.equal(geometry.legs.length, 2)
  assert.equal(geometry.boundaryLegs.length, 1)
  assert.equal(geometry.teleportArrivals.length, 2)
  assert.equal(hitTestRoute(geometry, gameToMapCoordinate(0, 0), 1)?.type, 'boundary')
  assert.equal(hitTestRoute(geometry, gameToMapCoordinate(-699, 0), 1)?.type, 'walk')
  assert.equal(
    geometry.legs.reduce((sum, l) => sum + l.distance, 0),
    25,
  )
})

test('switching language updates floor connectors and open route details without replanning', async (t) => {
  const original = i18n.language
  t.after(async () => {
    await i18n.changeLanguage(original)
  })
  await i18n.changeLanguage('zh-CN')
  const [boundary] = buildRouteLegs([
    route([point('west', -690, 912), point('east', 685, 912)]),
  ]).boundaryLegs
  const zh = localizeMap(await readMapDataset(), 'zh-CN')
  const en = localizeMap(zh, 'en')
  const connector = zh.connectors.find((c) => c.id === 'mark-132002')!
  const translated = en.connectors.find((c) => c.id === connector.id)!
  assert.notEqual(connector.name, translated.name)
  const { stateId, fromLevelId, toLevelId } = connector
  const path = route([
    { ...point('first', 0, stateId), levelId: fromLevelId },
    { ...point('second', 10, stateId), levelId: toLevelId, connector },
  ])
  const plan = {
    groups: [
      {
        id: 'group',
        label: '',
        mapName: '',
        stateId,
        levelId: toLevelId,
        gravityType: 1 as const,
        echoCount: 2,
        route: path,
      },
    ],
    totalPoints: 2,
    totalCost: 10,
  }
  const [jump] = buildRouteLegs([path]).boundaryLegs
  await i18n.changeLanguage('en')
  const updated = relabelRoute(en, plan, jump)
  const result = updated.plan!.groups[0].route
  assert.equal(result.points[1].connector?.name, translated.name)
  assert.equal(updated.leg?.from.name, translated.name)
  assert.equal(updated.leg?.to.name, translated.name)
  assert.equal(updated.plan!.totalCost, plan.totalCost)
  assert.deepEqual(
    result.points.map((p) => p.id),
    ['first', 'second'],
  )
  assert.equal(path.points[1].connector?.name, connector.name)

  assert.equal(
    relabelRoute(en, null, boundary).leg?.from.name,
    translations.en.echoMap.boundary + ' 1',
  )
})
