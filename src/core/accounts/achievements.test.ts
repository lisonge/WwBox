import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  editAchievement,
  filterAchievements,
  getExclusiveAchievements,
  isFinished,
  parseAccountView,
  exportPayload,
  summarize,
  type Filters,
} from './achievement-view.ts'
import { accountSchema } from './achievements.ts'
import { serializeCatalog } from '#root/build/public-catalog.ts'
import { parseCatalog, createAchievementView } from '#src/core/catalog/model.ts'

const catalog = parseCatalog(JSON.parse(await serializeCatalog()))
const preview = createAchievementView(catalog)
const parseCompact = (input: unknown) => parseAccountView(input, catalog)

test('imports reject full exports and non-string UIDs', () => {
  const current = exportPayload(preview)
  assert.equal(current.schemaVersion, 3)
  assert.doesNotThrow(() => parseCompact(current))
  assert.throws(() => parseCompact(catalog))
  assert.throws(() => parseCompact(preview))
  for (const uid of [10001, '0010001', ' 10001 ', undefined]) {
    assert.throws(() => parseCompact({ ...current, uid }))
  }
})

test('manual progress exports only the current account format and survives reload', () => {
  const item = preview.achievements.find((entry) => entry.inMainMenu && entry.previousId === -1)!
  const edited = editAchievement(preview, item.id, true, catalog)
  const payload = exportPayload(edited)
  assert.equal(payload.schemaVersion, 3)
  assert.equal('categories' in payload, false)
  assert.equal(
    isFinished(parseCompact(payload).achievements.find((entry) => entry.id === item.id)!),
    true,
  )
})

test('exclusive options stay adjacent through sorting, searching, and filtering', () => {
  const ids = [200710, 200711]
  const first = preview.achievements.find((item) => item.id === ids[0])!
  const second = {
    ...preview.achievements.find((item) => item.id === ids[1])!,
    astrite: 10,
    visibleForAccount: true,
    status: 'completed' as const,
  }
  const unrelated = {
    ...preview.achievements.find((item) => item.id === 200712)!,
    astrite: 7,
    hidden: true,
  }
  const items = [second, unrelated, first]
  const groups = getExclusiveAchievements(items)
  const filter = (patch: Partial<Filters> = {}) =>
    filterAchievements(
      items,
      { group: null, language: 'zh-Hans', query: '', ...patch },
      undefined,
      undefined,
      groups,
    ).map((item) => item.id)

  assert.deepEqual(filter({ sort: 'reward' }), [...ids, unrelated.id])
  assert.deepEqual(filter({ query: '20071' }), [])
  assert.deepEqual(filter({ query: ' 恒定不变的星海 ', visibility: 'visible' }), ids)
  assert.deepEqual(filter({ query: '独自凝望的星海' }), ids)
  assert.deepEqual(filter({ status: 'finished' }), ids)
  assert.deepEqual(filter({ hideCompleted: true }), [unrelated.id])
  const summary = summarize(items, groups)
  assert.equal(summary.total, 2)
  assert.equal(summary.finished, 1)
  assert.equal(summary.hidden, 2)
  assert.equal(summary.astrite, 17)
})

test('completion snapshots retain new single, stage and exclusive completions until reapplied', () => {
  const ids = [100101, 100402, 100403, 100411, 200710, 200711]
  const completedIds = new Set([100101, 100402, 200710])
  const items = preview.achievements
    .filter((item) => ids.includes(item.id))
    .map((item) => (completedIds.has(item.id) ? { ...item, status: 'completed' as const } : item))
  const groups = getExclusiveAchievements(items)
  const filter = (snapshot?: ReadonlySet<number>) =>
    filterAchievements(
      items,
      { group: null, language: 'zh-Hans', query: '', hideCompleted: true },
      undefined,
      snapshot,
      groups,
    ).map((item) => item.id)

  assert.deepEqual(filter(new Set()), ids)
  assert.deepEqual(filter(completedIds), [100403, 100411])
  assert.deepEqual(filter(), [100403, 100411])
})

test('stage edits persist every linked change in a compact archive and survive reimport', () => {
  const ids = [100402, 100403, 100411]
  const stages = ids.map((id) => preview.achievements.find((item) => item.id === id)!)
  const data = parseCompact({
    schemaVersion: 3,
    kind: 'account-progress',
    complete: true,
    uid: '10001',
    capturedAt: '2020-01-02T00:00:00Z',
    resourceFingerprint: 'test',
    count: 3,
    completedCount: 0,
    starCount: 0,
    groupStates: [{ id: stages[0].groupId, unlocked: true }],
    achievements: stages.map((item, index) => ({
      id: item.id,
      previousId: item.previousId,
      nextId: item.nextId,
      currentProgress: 0,
      maxProgress: [50, 100, 200][index],
      hasGetReward: false,
      finishTimeRaw: null,
    })),
  })
  const middle = editAchievement(data, ids[1], true, catalog)
  const payload = accountSchema.parse(exportPayload(middle))
  assert.equal(payload.completedCount, 2)
  assert.equal(payload.starCount, stages[0].astrite + stages[1].astrite)
  assert.equal(payload.count, 3)
  assert.deepEqual(
    ids.map((id) => payload.achievements.find((item) => item.id === id)!.currentProgress),
    [50, 100, 0],
  )
  const reloaded = parseCompact(payload)
  assert.deepEqual(
    ids.map((id) => isFinished(reloaded.achievements.find((item) => item.id === id)!)),
    [true, true, false],
  )
  const last = editAchievement(reloaded, ids[2], true, catalog)
  const reverted = editAchievement(last, ids[1], false, catalog)
  const revertedPayload = accountSchema.parse(exportPayload(reverted))
  assert.equal(revertedPayload.completedCount, 1)
  assert.equal(revertedPayload.starCount, stages[0].astrite)
  assert.deepEqual(
    ids.map((id) => revertedPayload.achievements.find((item) => item.id === id)!.currentProgress),
    [50, 0, 0],
  )
  const cleared = editAchievement(parseCompact(revertedPayload), ids[0], false, catalog)
  assert.equal(cleared.completedCount, 0)
  assert.equal(cleared.starCount, 0)
})

test('switching an exclusive option updates a compact archive together', () => {
  const ids = [200710, 200711]
  const data = parseCompact({
    schemaVersion: 3,
    kind: 'account-progress',
    complete: true,
    uid: null,
    capturedAt: '2020-01-02T00:00:00Z',
    resourceFingerprint: 'test',
    count: 1,
    completedCount: 1,
    starCount: 5,
    groupStates: [{ id: 2007, unlocked: true }],
    achievements: [
      {
        id: ids[0],
        previousId: -1,
        nextId: -1,
        currentProgress: 1,
        maxProgress: 1,
        hasGetReward: true,
        finishTimeRaw: null,
      },
    ],
  })
  assert.equal(editAchievement(data, ids[1], true, catalog, { ids, replace: false }), data)
  const switched = editAchievement(data, ids[1], true, catalog, { ids, replace: true })
  const snapshot = accountSchema.parse(exportPayload(switched))
  assert.equal(snapshot.completedCount, 1)
  assert.equal(snapshot.starCount, 5)
  assert.deepEqual(
    snapshot.achievements.map(({ id, currentProgress }) => [id, currentProgress]),
    [
      [ids[1], 1],
      [ids[0], 0],
    ],
  )
  assert.deepEqual(
    parseCompact(snapshot)
      .achievements.filter((item) => ids.includes(item.id) && isFinished(item))
      .map((item) => item.id),
    [ids[1]],
  )
})

function readAccount() {
  const achievements = catalog.achievements.map((item) => ({
    id: item.id,
    previousId: item.previousId,
    nextId: item.nextId,
    currentProgress: item.id === 400205 ? null : 0,
    maxProgress: item.id === 400205 ? null : 1,
    hasGetReward: false,
    finishTimeRaw: null,
  }))
  return accountSchema.parse({
    schemaVersion: 3,
    kind: 'account-progress',
    complete: true,
    uid: '10001',
    capturedAt: '2020-01-02T00:00:00Z',
    resourceFingerprint: 'test',
    count: achievements.length,
    completedCount: 0,
    starCount: 0,
    achievements,
    groupStates: catalog.categories.flatMap((category) =>
      category.groups.map(({ id }) => ({ id, unlocked: true })),
    ),
  })
}

test('account view combines definitions and progress without serializing the view', () => {
  const account = readAccount()
  const merged = parseCompact(account)
  assert.equal(merged.uid, '10001')
  assert.equal('schemaVersion' in merged, false)
  for (const item of merged.achievements) {
    const definition = catalog.achievements.find((entry) => entry.id === item.id)!
    assert.deepEqual(item.texts, definition.texts)
    assert.equal(item.astrite, definition.astrite)
    assert.equal(item.status, 'in_progress')
  }
  assert.deepEqual(exportPayload(merged), account)
  assert.deepEqual(parseCompact(exportPayload(merged)), merged)
})
test('absent progress is unknown, excluded IDs stay filtered and new IDs survive export', () => {
  const account = readAccount()
  const future = {
    ...account,
    achievements: account.achievements.filter((a: { id: number }) => a.id !== 100101),
  }
  future.achievements.push({
    id: 999999,
    previousId: -1,
    nextId: -1,
    currentProgress: 0,
    maxProgress: 1,
    hasGetReward: false,
    finishTimeRaw: 0,
  })
  const merged = parseCompact(future)
  assert.equal(merged.achievements.find((a) => a.id === 100101)!.status, 'unknown')
  assert.ok(!merged.achievements.some((a) => [200704, 201196, 400205, 999999].includes(a.id)))
  assert.deepEqual(merged.unknownCatalogIds, [999999])
  const raw = accountSchema.parse(exportPayload(merged))
  assert.ok(raw.achievements.some((a) => a.id === 999999))
  assert.ok(raw.achievements.some((a) => a.id === 201196))
  assert.ok(raw.achievements.some((a) => a.id === 200704))
})

test('v3 imports ignore additional fields without weakening required data checks', () => {
  const account = readAccount()
  const extended = {
    ...account,
    extra: true,
    achievements: account.achievements.map((item) => ({ ...item, extra: 1 })),
    groupStates: account.groupStates.map((group) => ({ ...group, extra: 'new' })),
  }
  assert.deepEqual(exportPayload(parseCompact(extended)), account)
  assert.throws(() => parseCompact({ ...extended, schemaVersion: 4 }))
  assert.throws(() => parseCompact({ ...extended, count: undefined }))
})

test('compact validation rejects duplicate IDs, incomplete captures and bad progress', () => {
  const account = readAccount()
  assert.throws(() => parseCompact({ ...account, complete: false }))
  assert.throws(() => parseCompact({ ...account, count: 1 }))
  assert.throws(() =>
    parseCompact({
      ...account,
      achievements: account.achievements.map(() => account.achievements[0]),
    }),
  )
  assert.throws(() =>
    parseCompact({ ...account, groupStates: [account.groupStates[0], account.groupStates[0]] }),
  )
  assert.throws(() =>
    parseCompact({
      ...account,
      achievements: [
        { ...account.achievements[0], currentProgress: -1 },
        ...account.achievements.slice(1),
      ],
    }),
  )
})

test('editing compact progress updates its timestamp and preserves unrecognized IDs', () => {
  const account = readAccount()
  const input = {
    ...account,
    count: account.count + 1,
    achievements: [...account.achievements, { ...account.achievements[0], id: 999999 }],
  }
  const data = parseCompact(input)
  const item = data.achievements.find((entry) => !isFinished(entry))!
  const edited = editAchievement(data, item.id, true, catalog)
  const payload = accountSchema.parse(exportPayload(edited))
  assert.ok(Date.parse(payload.capturedAt) > Date.parse(data.capturedAt))
  assert.equal(payload.achievements.length, input.achievements.length)
  assert.ok(payload.achievements.some((entry) => entry.id === 999999))
  assert.equal(
    parseCompact(payload).achievements.find((entry) => entry.id === item.id)?.status,
    'completed',
  )
})
