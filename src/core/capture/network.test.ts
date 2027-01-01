import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCatalog } from '#src/core/catalog/model.ts'
import { serializeCatalog } from '#root/build/public-catalog.ts'
import { accountFromCapture, parseNetworkCapture } from './network.ts'

const catalog = parseCatalog(JSON.parse(await serializeCatalog()))

const capture = parseNetworkCapture({
  uid: '534301875',
  userName: 'U544301875A',
  capturedAt: '2027-01-01T18:00:00+08:00',
  resourceFingerprint: '4.0.0/4.0.13/4.0.13',
  finishCount: 3,
  starCount: 5,
  groups: [{ id: catalog.categories[0].groups[0].id, finishTime: 1, isReceive: true }],
  achievements: [
    { id: catalog.achievements[0].id, finishTime: 1700000000, isReceive: true, progress: 1 },
  ],
  chestCounts: [{ targetType: 1, targetId: 2, statType: 3, current: 4, total: 5 }],
  chestSlots: [{ field: 1, slotId: 2, markId: 3 }],
  explore: [{ areaId: 46, percent: 50, items: [] }],
})

test('capture merges with the catalog into a complete account archive', () => {
  const account = accountFromCapture(capture, catalog)
  assert.equal(account.schemaVersion, 3)
  assert.equal(account.uid, '534301875')
  assert.equal(account.starCount, 5)
  // Every catalog achievement is listed exactly once.
  assert.equal(account.count, catalog.achievements.length)
  assert.equal(new Set(account.achievements.map((a) => a.id)).size, account.count)
  // The captured entry keeps its progress; the rest stay unknown.
  const captured = account.achievements.find((a) => a.id === catalog.achievements[0].id)!
  assert.deepEqual(
    { currentProgress: captured.currentProgress, finishTimeRaw: captured.finishTimeRaw },
    { currentProgress: 1, finishTimeRaw: 1700000000 },
  )
  const unknown = account.achievements.find(
    (a) => a.id !== catalog.achievements[0].id && a.currentProgress === null,
  )
  assert.ok(unknown)
  assert.equal(unknown.hasGetReward, null)
  // Group unlock states mirror the server response.
  const groupIds = new Set(catalog.categories.flatMap((c) => c.groups.map((g) => g.id)))
  assert.equal(account.groupStates.length, groupIds.size)
  const unlocked = account.groupStates.filter((g) => g.unlocked).map((g) => g.id)
  assert.deepEqual(unlocked, [catalog.categories[0].groups[0].id])
})

test('a catalog update can recover progress for IDs unknown at capture time', () => {
  const account = accountFromCapture(capture, { ...catalog, achievements: [], categories: [] })
  assert.equal(account.count, 1)
  assert.equal(account.achievements[0].id, capture.achievements[0].id)
  assert.equal(account.achievements[0].finishTimeRaw, 1700000000)
  assert.deepEqual(account.groupStates, [{ id: capture.groups[0].id, unlocked: true }])
})

test('capture with a non-numeric uid stores a null uid', () => {
  const account = accountFromCapture({ ...capture, uid: 'no-uid' }, catalog)
  assert.equal(account.uid, null)
})

test('capture validation rejects malformed payloads', () => {
  assert.throws(() => parseNetworkCapture({ uid: 1 }))
  assert.throws(() => parseNetworkCapture({ ...capture, capturedAt: 'no-date' }))
})
