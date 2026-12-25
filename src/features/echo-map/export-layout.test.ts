import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createExportCards,
  EXPORT_MARGIN,
  EXPORT_WIDTH,
  EXPORT_SIZE_ERROR,
  type ExportCard,
} from './export/layout.ts'
import { createFullExportLayouts, fitExportLayouts } from './export/full-layout.ts'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import { createRoutePlanInput } from './route/plan-input.ts'
import { assignWalkColors } from './route/walk-colors.ts'
import { buildRouteLegs } from './route/route-legs.ts'
import { createRegionalExportPlan } from './export/region-groups.ts'
import type { RoutePlanResult, RoutePoint } from './domain/types.ts'

function samplePlan(count: number): RoutePlanResult {
  const start: RoutePoint = {
    id: 'start',
    name: '',
    echoId: null,
    stateId: 8,
    levelId: null,
    coordinate: { x: 0, y: 0, z: 0 },
    mapCoordinate: [0, 0],
  }
  return {
    totalCost: 0,
    totalPoints: count,
    groups: [
      {
        id: 'sample',
        label: 'Region',
        mapName: '',
        echoCount: 1,
        stateId: start.stateId,
        levelId: null,
        gravityType: 1,
        route: {
          algorithm: 'exact',
          totalCost: 0,
          startPointId: start.id,
          points: Array.from({ length: count }, (_, i) => ({
            ...start,
            id: String(i),
            teleportFrom: start,
            echoId: 'echo',
            mapCoordinate: [i % 5 === 4 ? 510 : 5, 100],
          })),
        },
      },
    ],
  }
}

function cards(count: number): ExportCard[] {
  return createExportCards(samplePlan(count))
}

test('walk colors follow nearby segments and survive regional export and intermediate crops', () => {
  const plan = samplePlan(5)
  const [a, b, far, crossing, parallel] = plan.groups[0].route.points
  a.mapCoordinate = [10, 0]
  b.teleportFrom = undefined
  b.mapCoordinate = [4000, 0]
  far.teleportFrom = { ...far.teleportFrom!, mapCoordinate: [0, 3000] }
  far.mapCoordinate = [50, 3000]
  crossing.teleportFrom = { ...crossing.teleportFrom!, mapCoordinate: [2000, -600] }
  crossing.mapCoordinate = [2000, 600]
  parallel.teleportFrom = { ...parallel.teleportFrom!, mapCoordinate: [1900, 10] }
  parallel.mapCoordinate = [2100, 10]

  assignWalkColors(plan.groups)
  assert.equal(a.walkColor, b.walkColor)
  assert.equal(far.walkColor, a.walkColor)
  const colors = new Set([a.walkColor, crossing.walkColor, parallel.walkColor])
  assert.equal(colors.has(undefined), false)
  assert.equal(colors.size, 3)
  const { legs } = buildRouteLegs([plan.groups[0].route])
  const regional = createRegionalExportPlan(plan, { mapNavigation: [], regionLabels: [] })
  const exported = createExportCards(regional)
  assert.ok(exported.some((card) => !card.targetIds.length))
  for (const card of exported) {
    const firstLeg = legs.filter((leg) => leg.type === 'teleport')[card.section - 1]
    assert.equal(card.walkColor, firstLeg.walkColor)
  }
})

function checkLayout(source: ExportCard[], maxSide: number, maxPixels: number) {
  const images = createFullExportLayouts(source, { maxSide, maxPixels })
  assert.deepEqual(
    images.flatMap((image) => image.cards.map((card) => card.number)),
    source.map((card) => card.number),
  )
  for (const { width, height, cards, banners } of images) {
    assert.ok(width <= maxSide && height <= maxSide && width * height <= maxPixels)
    assert.equal(banners.length, width / EXPORT_WIDTH)
    const rectangles = [...cards, ...banners]
    for (const [i, a] of rectangles.entries()) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= width && a.y + a.height <= height)
      for (const b of rectangles.slice(i + 1)) {
        assert.ok(
          a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
        )
      }
    }
  }
  return images
}

test('short exports stay in a single pair of columns and a lone crop fills the image', () => {
  const [image] = checkLayout(cards(5), 65535, 100_000_000)
  assert.equal(image.width, EXPORT_WIDTH)
  assert.equal(cards(1)[0].width, EXPORT_WIDTH - 2 * EXPORT_MARGIN)
})

test('a distant teleport icon fits alongside its arrival without adding a route stop', async () => {
  const dataset = await readMapDataset()
  const marker = dataset.navigationPoints.find((p) => p.mode === 'fast-travel')!
  const [arrival] = createRoutePlanInput(dataset, [], [marker]).startPoints
  const [x, y] = arrival.mapCoordinate
  const plan = samplePlan(1)
  const target = plan.groups[0].route.points[0]
  target.teleportFrom = arrival
  target.mapCoordinate = [x + 10, y + 10]
  marker.coordinate = { ...marker.coordinate, mapX: x - 300, mapY: y - 400 }
  const [card] = createExportCards(plan, dataset)
  assert.deepEqual(
    card.nodes.map((node) => node.point),
    [arrival, target],
  )
  assert.deepEqual(card.targetIds, [target.id])
  for (const [a, b] of [[x - 300, y - 400], [x, y], target.mapCoordinate]) {
    assert.ok(Math.abs(a - card.center[0]) / card.resolution < card.mapSize[0] / 2 - 15)
    assert.ok(Math.abs(b - card.center[1]) / card.resolution < card.mapSize[1] / 2 - 15)
  }
})

test('long exports wrap into extra columns before splitting, keeping wide cards and area headings intact', () => {
  const source = cards(100)
  const images = checkLayout(source, 65535, 100_000_000)
  assert.equal(images.length, 1)
  assert.ok(images[0].width > EXPORT_WIDTH)
  assert.ok(images[0].height <= images[0].width * 16)
  const constrained = checkLayout(source, 8000, 100_000_000)
  assert.equal(constrained.length, 1)
  assert.ok(constrained[0].width > images[0].width)
})

test('only device limits split images and the entire route remains in order', () => {
  const source = cards(100)
  assert.ok(checkLayout(source, 3000, 100_000_000).length > 1)
  assert.ok(checkLayout(source, 65535, 5_000_000).length > 1)
  assert.throws(() => createFullExportLayouts(source, { maxSide: EXPORT_WIDTH - 1 }), {
    message: EXPORT_SIZE_ERROR,
  })
})

test('routes larger than one canvas still generate every crop', () => {
  const source = cards(3200)
  const images = createFullExportLayouts(source, { maxPixels: 256 * 1024 * 1024 })
  assert.ok(images.length > 1)
  assert.deepEqual(
    images.flatMap((image) => image.cards.flatMap((card) => card.targetIds)),
    Array.from({ length: 3200 }, (_, i) => String(i)),
  )
})

test('JPEG area probes find the smallest file count and balance the final image', async () => {
  const source = cards(100)
  const budget = 18_000_000
  const result = await fitExportLayouts(
    source,
    65535,
    async (width, height) => width * height <= budget,
  )
  assert.equal(result.length, 2)
  assert.ok(result.every(({ width, height }) => width * height <= budget))
  assert.ok(Math.abs(result[0].height - result[1].height) < 1000)
  await assert.rejects(
    fitExportLayouts(source, 65535, async () => false),
    { message: EXPORT_SIZE_ERROR },
  )
})

test('low canvas limits do not require encoding every possible split', async () => {
  const source = cards(1200)
  let probes = 0
  const budget = 16_000_000
  const result = await fitExportLayouts(source, 65535, async (width, height) => {
    probes++
    return width * height <= budget
  })
  assert.equal(result.length, createFullExportLayouts(source, { maxPixels: budget }).length)
  assert.ok(probes < result.length)
})
