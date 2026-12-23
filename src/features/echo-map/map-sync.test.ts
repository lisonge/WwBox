import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shallow } from 'zustand/vanilla/shallow'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import type { Explorer } from '#src/stores/echo-map/slices/types.ts'
import { localizeMap } from './domain/game-text.ts'
import { selectMapDataset } from './domain/map-data.ts'
import { pointIndex } from './domain/point-index.ts'
import { initialSession } from './domain/session.ts'
import { createPointLayers } from './map/point-layers.ts'
import { pointLayerUpdate, selectMapState } from './map/sync.ts'

const data = selectMapDataset(await readMapDataset())
const initial = { ...initialSession, data }
const selected = { ...initial, echoes: ['390077033'] }

test('point lookup preserves source order, distinct settlement markers and localized objects', () => {
  const index = pointIndex(data)
  const all = [...data.echoLocations, ...data.navigationPoints]
  for (const point of all) assert.equal(index.get(point.id), point)
  const nest = data.echoLocations.find((p) => p.markId)!
  const mark = data.navigationPoints.find((p) => p.id === nest.markId)!
  assert.deepEqual(index.select([mark.id, 'boundary:out', nest.id, mark.id]), [nest, mark])
  const en = localizeMap(data, 'en')
  assert.equal(
    pointIndex(en).get(nest.id),
    en.echoLocations.find((p) => p.id === nest.id),
  )
  assert.notEqual(pointIndex(en).get(mark.id), mark)
  assert.equal(pointIndex(data), index)
})

test('echo selection and travel filters preserve unrelated OpenLayers sources', (t) => {
  const points = createPointLayers(undefined, { pixelRatio: 1, echoGrouping: 'individual' })
  t.after(() => points.dispose())
  points.update(pointLayerUpdate(initial)!)
  function sourceFor(category: string) {
    return points.layers
      .map((layer) => layer.getSource()!)
      .find((source) => source.getFeatures()[0]?.get('mapPoint').category === category)!
  }
  const labels = sourceFor('region-name')
  const navigation = sourceFor('navigation')
  const labelsRevision = labels.getRevision()
  const navigationRevision = navigation.getRevision()
  points.update(pointLayerUpdate(selected, initial)!)
  assert.equal(navigation.getRevision(), navigationRevision)
  assert.equal(labels.getRevision(), labelsRevision)
  const echoes = sourceFor('echo')
  const echoRevision = echoes.getRevision()
  const allMarks = { ...selected, hideLocal: false }
  points.update(pointLayerUpdate(allMarks, selected)!)
  assert.equal(echoes.getRevision(), echoRevision)
  assert.ok(navigation.getRevision() > navigationRevision)
  assert.equal(labels.getRevision(), labelsRevision)
  points.update(pointLayerUpdate({ ...allMarks, echoes: [] }, allMarks)!)
  assert.equal(echoes.getFeatures().length, 0)
})

test('floor and language changes refresh badges and names independently', () => {
  assert.equal(pointLayerUpdate(selected, selected), undefined)
  const hidden = pointLayerUpdate({ ...selected, hideOtherFloorEchoes: true }, selected)!
  assert.ok(hidden.echoes)
  assert.equal(hidden.navigation, undefined)
  const floor = pointLayerUpdate({ ...selected, levelId: '-1/1' }, selected)!
  assert.ok(floor.echoes && floor.navigation)
  assert.equal(floor.labels, undefined)
  const translated = pointLayerUpdate({ ...selected, data: localizeMap(data, 'en') }, selected)!
  assert.ok(translated.echoes && translated.navigation && translated.labels)
})

test('map subscription ignores list filters and saved viewport but follows interactive changes', () => {
  const state = {
    ...selected,
    selected: [],
    candidate: null,
    focus: null,
    floorRequest: null,
    plan: null,
    planning: null,
  }
  const snapshot = selectMapState(state)
  const changed = (patch: Partial<Explorer>) =>
    !shallow(snapshot, selectMapState({ ...state, ...patch }))
  assert.equal(
    changed({ search: 'C1', sonatas: ['1'], costs: [1], viewport: { center: [10, 20], zoom: 1 } }),
    false,
  )
  assert.ok(changed({ echoes: [] }))
  assert.ok(changed({ floorRequest: { id: '-1/1', status: 'loading' } }))
  assert.ok(changed({ selected: [data.echoLocations[0].id] }))
  assert.ok(changed({ plan: { groups: [], totalPoints: 0, totalCost: 0 } }))
})
