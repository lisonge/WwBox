import assert from 'node:assert/strict'
import test from 'node:test'
import { groupEchoSpawns } from './lib/game/group-echo-spawns.ts'
import { matchSettlementSpawns } from './lib/game/settlements.ts'
import { findDailyFollowups } from './lib/game/spawn-refresh.ts'

test('only a paired daily treasure encounter replaces a non-refreshing prerequisite', () => {
  const first = { stateId: 8, type: 3, noRefresh: true, daily: false, prerequisite: undefined }
  const daily = { ...first, noRefresh: false, daily: true, prerequisite: 1 }
  const plays = new Map<number, typeof first | typeof daily>([
    [1, first],
    [2, daily],
    [3, { ...daily, stateId: 9 }],
    [4, { ...daily, type: 4 }],
    [5, { ...daily, prerequisite: 2 }],
    [6, { ...daily, daily: false }],
    [7, { ...daily, prerequisite: 8 }],
    [8, { ...first, type: 4 }],
    [9, { ...daily, prerequisite: 10 }],
    [11, { ...daily, prerequisite: undefined }],
  ])
  assert.deepEqual([...findDailyFollowups(plays)], [[1, 2]])
})

function spawn(entityId: number, x: number, y = 0, z = 0) {
  return {
    stateId: 8,
    levelId: null,
    inverted: false,
    areaId: 4001002,
    group: 'Entity/8/' + entityId,
    entityId,
    echoId: '6000227',
    x,
    y,
    z,
  }
}

test('only a complete match of the settlement templates replaces nearby world placements', () => {
  const mark = { stateId: 8, coordinate: { x: 0, y: 0, z: 0 } }
  const rows = ['a', 'b', 'a'].map((blueprint, i) => ({
    ...spawn(i, i),
    blueprint,
    refreshDisabled: true,
  }))
  const extra = [
    { ...rows[0], stateId: 9 },
    { ...rows[0], z: 50 },
    { ...rows[0], refreshDisabled: false },
    { ...rows[0], group: 'LevelPlay/8/1' },
  ]
  assert.deepEqual(matchSettlementSpawns([...rows, ...extra], mark, ['a', 'a', 'b']), rows)
  assert.deepEqual(matchSettlementSpawns(rows, mark, ['b', 'a', 'b']), [])
  assert.deepEqual(matchSettlementSpawns(rows, mark, ['a', 'b']), [])
})

test('nearby independent spawns share a real central spawn and retain both species', () => {
  const rows = [
    { ...spawn(301750006, 13405.15, -5360.8, 163.2807), echoId: '6000230' },
    spawn(301750007, 13406.95, -5357.1, 163.5235),
    spawn(301750008, 13403.95, -5355.8, 163.9976),
    spawn(301750009, 13401.95, -5358.1, 163.9056),
  ]
  const result = groupEchoSpawns(rows.toReversed())
  assert.equal(result.beforeMerge, 4)
  assert.deepEqual(result.groups, [{ anchor: rows[2], rows }])
})

test('spatial merging respects map, floor, gravity, horizontal distance and height', () => {
  const first = spawn(1, 0)
  const second = spawn(2, 0)
  for (const other of [
    { ...second, stateId: 9 },
    { ...second, levelId: '-1/10' },
    { ...second, inverted: true },
    { ...second, x: 15, y: 15 },
    { ...second, x: 20.001 },
    { ...second, z: -3.001 },
  ]) {
    assert.equal(groupEchoSpawns([first, other]).groups.length, 2)
  }
  assert.equal(groupEchoSpawns([first, spawn(2, 20, 0, 3)]).groups.length, 1)
  assert.equal(groupEchoSpawns([first, spawn(2, 12, 16)]).groups.length, 1)
})

test('nearby anchors cannot form a chain across a distant pair', () => {
  const result = groupEchoSpawns([spawn(3, 22), spawn(2, 11), spawn(1, 0)])
  assert.equal(result.groups.length, 2)
  assert.deepEqual(result.groups.flatMap((g) => g.rows.map((r) => r.entityId)).sort(), [1, 2, 3])
})

test('the spatial pass keeps existing game groups intact after the 25 m split', () => {
  const rows = [spawn(1, 0), spawn(2, 20), spawn(3, 60)].map((r) => ({ ...r, group: 'camp' }))
  const result = groupEchoSpawns([...rows, spawn(4, 22)])
  assert.equal(result.beforeMerge, 3)
  assert.deepEqual(
    result.groups.map((g) => g.rows.map((r) => r.entityId)),
    [[1, 2, 4], [3]],
  )
})

test('a new anchor stays within reach of both original anchors even for spread-out groups', () => {
  const rows = [-1, 0, 21, 19, 20, 44, 44].map((x, i) => ({
    ...spawn(i, x),
    group: i < 3 ? 'first' : 'second',
  }))
  const result = groupEchoSpawns(rows)
  assert.equal(result.beforeMerge, 2)
  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0].anchor.x, 20)
})
