import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionSchema, initialSession } from './domain/session.ts'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import { createRouteGroupCandidates } from './route/route-groups.ts'
import { createRoutePlanInput } from './route/plan-input.ts'
import { packRoute, unpackRoute, UnreachableFloor } from './route/worker-client.ts'
import { readFileSync } from 'node:fs'
import { buildRouteLegs, hitTestRoute } from './route/route-legs.ts'
import { walkingDistance, walkingSegments } from './route/boundary-path.ts'

test('map session drops invalid ids and preserves selected targets independently of the candidate filters', async () => {
  const dataset = await readMapDataset()
  const session = {
    ...initialSession,
    echoes: [dataset.echoes[0].id],
    sonatas: [dataset.sonatas[1].id],
  }
  assert.deepEqual(
    sessionSchema(dataset).parse({
      ...session,
      echoes: [...session.echoes, 'unknown'],
      sonatas: [...session.sonatas, 'unknown'],
      viewport: { center: [NaN, 0], zoom: 1 },
      stateId: -1,
      levelId: 'invalid',
    }),
    session,
  )
})

test('WASM covers each real target exactly once with correct walking and teleport costs', async () => {
  const dataset = await readMapDataset()
  const all = new Set(dataset.echoes.map((e) => e.id))
  const groups = createRouteGroupCandidates(
    dataset,
    dataset.echoLocations,
    dataset.navigationPoints,
    all,
  )
  const bytes = readFileSync(
    'crates/route-planner/target/wasm32-unknown-unknown/release/route_planner.wasm',
  )
  const { instance } = await WebAssembly.instantiate(bytes)
  const core = instance.exports as unknown as {
    reserve: (n: number) => number
    memory: WebAssembly.Memory
    plan: () => number
  }
  assert.ok(groups.length > 1)
  for (const g of groups) {
    if (!g.locations.length) continue
    const input = createRoutePlanInput(dataset, g.locations, g.navigationPoints, all)
    const packed = packRoute(input)
    const ptr = core.reserve(packed.length)
    new Float64Array(core.memory.buffer, ptr, packed.length).set(packed)
    const size = core.plan()
    const route = unpackRoute(input, new Float64Array(core.memory.buffer, ptr, size))
    assert.deepEqual(new Set(route.points.map((p) => p.id)), new Set(input.points.map((p) => p.id)))
    const distance = route.points.reduce((sum, p, i) => {
      const from = p.teleportFrom ?? route.points[i - 1]
      if (!from) return sum
      if (p.connector) {
        const legs = walkingSegments(from, p, true)
        return (
          sum + p.connector.traversalCost + legs.reduce((n, [a, b]) => n + walkingDistance(a, b), 0)
        )
      }
      return sum + walkingDistance({ ...from, levelId: p.levelId }, p)
    }, 0)
    assert.ok(Number.isFinite(distance) && Math.abs(distance - route.totalCost) < 1e-6, g.id)
  }
})

test('WASM routes through the least expensive real connector and never draws a wall crossing', async () => {
  const bytes = readFileSync(
    'crates/route-planner/target/wasm32-unknown-unknown/release/route_planner.wasm',
  )
  const { instance } = await WebAssembly.instantiate(bytes)
  const core = instance.exports as unknown as {
    reserve: (n: number) => number
    memory: WebAssembly.Memory
    plan: () => number
  }
  const dataset = await readMapDataset()
  const source = dataset.navigationPoints.find((p) => p.mode === 'fast-travel' && p.gameCoordinate)!
  const target = dataset.echoLocations.find(
    (p) => p.stateId === source.stateId && p.gameCoordinate,
  )!
  const start = {
    ...source,
    levelId: 'upper',
    gameCoordinate: { x: 0, y: 0, z: 0 },
    teleportCoordinate: undefined,
  }
  const end = { ...target, levelId: 'lower', gameCoordinate: { x: 10, y: 0, z: 10 } }
  const link = {
    name: 'Passage',
    id: 'stairs',
    fromLevelId: 'lower',
    toLevelId: 'upper',
    from: { x: 8, y: 0, z: 10 },
    to: { x: 1, y: 0, z: 0 },
    stateId: source.stateId,

    traversalCost: 4,
  }
  function solve(connectors: (typeof link)[], levelId: string | null = start.levelId) {
    const input = createRoutePlanInput({ ...dataset, connectors }, [end], [{ ...start, levelId }])
    const packed = packRoute(input)
    const ptr = core.reserve(packed.length)
    new Float64Array(core.memory.buffer, ptr, packed.length).set(packed)
    const size = core.plan()
    return unpackRoute(input, new Float64Array(core.memory.buffer, ptr, size))
  }
  assert.throws(() => solve([]), UnreachableFloor)
  assert.throws(() => solve([], null), UnreachableFloor)
  assert.throws(() => solve([{ ...link, stateId: -1 }]), UnreachableFloor)
  const result = solve([{ ...link, id: 'lift', traversalCost: 9 }, link])
  assert.equal(result.totalCost, 7)
  const point = result.points[0]
  assert.equal(point.connector?.id, 'stairs')
  const legs = walkingSegments(point.teleportFrom!, point, true)
  assert.equal(legs.length, 2)
  for (const [a, b] of legs) assert.equal(a.levelId, b.levelId)
  const geometry = buildRouteLegs([result])
  assert.deepEqual(
    geometry.legs.map((l) => [l.from.levelId, l.to.levelId]),
    [
      ['upper', 'upper'],
      ['lower', 'lower'],
    ],
  )
  assert.equal(geometry.boundaryLegs.length, 1)
  const jump = geometry.boundaryLegs[0]
  assert.equal(jump.distance, 0)
  const mid = jump.from.mapCoordinate.map((v, i) => (v + jump.to.mapCoordinate[i]) / 2)
  assert.equal(hitTestRoute(geometry, mid, 0.1), jump)
})
