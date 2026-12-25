import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readMapDataset } from '#root/scripts/echo-map/lib/map-data.ts'
import { selectMapDataset } from './domain/map-data.ts'
import { initialSession, type Session } from './domain/session.ts'
import { readShare, sharePath, webMapUrl } from './share/index.ts'

const data = selectMapDataset(await readMapDataset())

function roundTrip(patch: Partial<Session>, route = false) {
  const session = { ...initialSession, ...patch }
  const path = sharePath(session, route)
  assert.match(path, /^\/map\/1\/[A-Za-z0-9_-]+$/)
  const [, , version, payload] = path.split('/')
  assert.deepEqual(readShare(version, payload, data), { saved: session, route })
  return path
}

test('V1 keeps stable short IDs and leaves device layout out of links', () => {
  const wolf = { echoes: ['390077033'] }
  assert.equal(roundTrip(wolf, true), '/map/1/BAgF')
  assert.equal(
    sharePath(
      { ...initialSession, ...wolf, collapsed: true, sheetOpen: true, floorList: true, scale: 75 },
      true,
    ),
    '/map/1/BAgF',
  )
  roundTrip({})
  for (const { id } of data.echoes) roundTrip({ echoes: [id] })
})

test('V1 round-trips all Echo and Sonata selections independently of their order', () => {
  const echoes = data.echoes.map((e) => e.id)
  const sonatas = data.sonatas.map((e) => e.id)
  const path = roundTrip(
    { echoes, sonatas, costs: [1, 3], hideLocal: false, hideOtherFloorEchoes: true },
    true,
  )
  assert.equal(
    sharePath(
      {
        ...initialSession,
        echoes: echoes.toReversed(),
        sonatas: sonatas.toReversed(),
        costs: [3, 1],
        hideLocal: false,
        hideOtherFloorEchoes: true,
      },
      true,
    ),
    path,
  )
  assert.ok(new URL(path, webMapUrl).href.length < 100)
  roundTrip({ echoes: echoes.filter((_, i) => i % 2 === 0), sonatas: ['2'], costs: [3] })
})

test('V1 preserves map, floor, gravity and signed viewport coordinates', () => {
  for (const state of data.states) {
    roundTrip({ stateId: state.id, gravity: state.gravityTiles.length ? 2 : 1 })
    for (const layer of state.layeredMaps)
      for (const floor of layer.floors) {
        roundTrip({
          stateId: state.id,
          levelId: floor.id,
          viewport: { center: [1370.15347, -2570.34875], zoom: -0.75214 },
        })
      }
  }
})

test('invalid or unsupported shares do not restore partial selections', () => {
  assert.equal(readShare('10', 'AA', data).error, 'echoMap.shareUnsupported')
  for (const payload of ['', 'AA!', 'BA', 'EA', 'AAg', 'AA__F', 'CA', 'A_']) {
    assert.equal(readShare('1', payload, data).error, 'echoMap.shareInvalid', payload)
  }
})
