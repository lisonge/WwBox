import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  editAchievement,
  filterAchievements,
  getAchievementStages,
  isFinished,
  parseAccountView,
  plainText,
  progressRatio,
  summarize,
  type Filters,
} from '#src/core/accounts/achievement-view.ts'
import { parseCatalog, createAchievementView, createCatalogAchievement } from '#src/core/catalog/model.ts'
import { exclusionReason } from '#src/core/catalog/exclusions.ts'
import { serializeCatalog } from '#root/build/public-catalog.ts'

const catalog = parseCatalog(JSON.parse(await serializeCatalog()))
const filters: Filters = {
  query: '',
  language: 'zh-Hans',
  category: null,
  group: null,
  status: 'all',
  visibility: 'all',
  sort: 'id',
}

test('search matches numbers in multilingual text but ignores achievement IDs', () => {
  const base = createAchievementView(catalog).achievements.find((item) => item.id === 100101)!
  const makeItem = (id: number, title: string, description: string, englishTitle: string) => ({
    ...base,
    id,
    previousId: -1,
    nextId: -1,
    texts: { 'zh-Hans': { title, description }, en: { title: englishTitle, description: '' } },
  })
  const items = [
    makeItem(100101, '普通成就', '完成任务', 'Ordinary achievement'),
    makeItem(200001, '挑战100次', '完成挑战', 'Challenge'),
    makeItem(200002, '伤害成就', '累计造成1000点伤害', 'Deal 1000 damage'),
    makeItem(200003, '记录成就', '累计100101条记录', 'Records'),
  ]
  const search = (query: string, language = 'zh-Hans') =>
    filterAchievements(items, { ...filters, query, language }).map((item) => item.id)
  assert.deepEqual(search('100'), [200001, 200002, 200003])
  assert.deepEqual(search(' 100101 '), [200003])
  assert.deepEqual(search('200001'), [])
  assert.deepEqual(search('10010'), [200003])
  assert.deepEqual(search('挑战100'), [200001])
  assert.deepEqual(search('100', 'en'), [200001, 200002, 200003])
  assert.deepEqual(search('DEAL 1000', 'en'), [200002])
})
test('manual stage edits complete predecessors and cancel successors with accurate totals', async () => {
  const data = createAchievementView(catalog)
  const ids = [100402, 100403, 100411]
  const stages = getAchievementStages(data.achievements).get(ids[1])!
  const states = (value: typeof data) =>
    ids.map((id) => isFinished(value.achievements.find((item) => item.id === id)!))

  const middle = editAchievement(data, ids[1], true)
  assert.deepEqual(states(middle), [true, true, false])
  assert.equal(middle.completedCount, data.completedCount + 2)
  assert.equal(middle.starCount, data.starCount + stages[0].astrite + stages[1].astrite)
  assert.equal(editAchievement(middle, ids[1], true), middle)
  assert.equal(
    middle.achievements.find((item) => item.id === ids[2]),
    stages[2],
  )

  const last = editAchievement(middle, ids[2], true)
  assert.deepEqual(states(last), [true, true, true])
  assert.equal(last.completedCount, data.completedCount + 3)
  assert.equal(last.starCount, data.starCount + stages.reduce((sum, item) => sum + item.astrite, 0))
  assert.equal(
    last.achievements.find((item) => item.id === ids[0]),
    middle.achievements.find((item) => item.id === ids[0]),
  )
  const directLast = editAchievement(data, ids[2], true)
  assert.deepEqual(states(directLast), [true, true, true])

  const reverted = editAchievement(last, ids[1], false)
  assert.deepEqual(states(reverted), [true, false, false])
  assert.equal(reverted.completedCount, data.completedCount + 1)
  assert.equal(reverted.starCount, data.starCount + stages[0].astrite)
  for (const id of ids.slice(1)) {
    const item = reverted.achievements.find((item) => item.id === id)!
    assert.equal(item.currentProgress, 0)
    assert.equal(item.finishTimeRaw, null)
  }
  const cleared = editAchievement(reverted, ids[0], false)
  assert.deepEqual(states(cleared), [false, false, false])
  assert.equal(cleared.completedCount, data.completedCount)
  assert.equal(cleared.starCount, data.starCount)
  assert.equal(editAchievement(cleared, ids[0], false), cleared)
  assert.equal(
    cleared.achievements.find((item) => item.id === 100101),
    data.achievements.find((item) => item.id === 100101),
  )
})
test('catalog and view have distinct fields and preserve the main hierarchy', () => {
  const data = createAchievementView(catalog)
  assert.equal('schemaVersion' in catalog, false)
  assert.equal('uid' in catalog, false)
  assert.equal('capturedAt' in catalog, false)
  assert.equal('currentProgress' in catalog.achievements[0], false)
  assert.equal('unlocked' in catalog.categories[0].groups[0], false)
  assert.equal('schemaVersion' in data, false)
  assert.equal('complete' in data, false)
  assert.equal(data.account, null)
  assert.equal(data.categories.length, 4)
  assert.equal(data.categories.flatMap((category) => category.groups).length, 41)
  assert.equal(data.count, 1414)
  assert.ok(data.achievements.every((item) => item.inMainMenu && item.status === 'unknown'))
  assert.deepEqual(
    new Set(
      data.categories.flatMap((category) =>
        category.groups.flatMap((group) => group.achievementIds),
      ),
    ),
    new Set(data.achievements.map((item) => item.id)),
  )
  assert.equal(summarize(data.achievements).astrite, 9395)
})

test('catalog validation rejects duplicate IDs, broken hierarchy and archive fields', () => {
  assert.throws(() => parseCatalog({ ...catalog, schemaVersion: 2 }))
  assert.throws(() => parseCatalog({ ...catalog, uid: '10001' }))
  assert.throws(() => parseCatalog({ ...catalog, categories: [] }))
  assert.throws(() =>
    parseCatalog({
      ...catalog,
      achievements: [catalog.achievements[0], ...catalog.achievements.slice(0, -1)],
    }),
  )
  const broken = structuredClone(catalog)
  broken.categories[0].groups[0].categoryId = -1
  assert.throws(() => parseCatalog(broken))
  const mixed = structuredClone(catalog)
  Object.assign(mixed.achievements[0], { currentProgress: 1 })
  assert.throws(() => parseCatalog(mixed))
  assert.throws(() => parseAccountView({ schemaVersion: 2, complete: true }, catalog))
  assert.throws(() => parseAccountView(catalog, catalog))
})

test('visibility, hidden state and completion are independent filters', () => {
  const base = createAchievementView(catalog).achievements.find((item) => item.id === 100101)!
  const items = [
    { ...base, id: 900001, hidden: true, visibleForAccount: false, status: 'completed' as const },
    { ...base, id: 900002, hidden: false, visibleForAccount: true, status: 'in_progress' as const },
    { ...base, id: 900003, hidden: true, visibleForAccount: true, status: 'unknown' as const },
  ]
  assert.deepEqual(
    filterAchievements(items, { ...filters, visibility: 'hidden' }).map((item) => item.id),
    [900001, 900003],
  )
  assert.deepEqual(
    filterAchievements(items, { ...filters, visibility: 'visible' }).map((item) => item.id),
    [900002, 900003],
  )
  assert.deepEqual(
    filterAchievements(items, { ...filters, status: 'finished' }).map((item) => item.id),
    [900001],
  )
})

test('linked stages remain adjacent and searches retain stage order', () => {
  const data = createAchievementView(catalog)
  const ids = [100402, 100403, 100411]
  const matches = filterAchievements(data.achievements, filters).map((item) => item.id)
  assert.deepEqual(matches.slice(matches.indexOf(ids[0]), matches.indexOf(ids[0]) + 3), ids)
  assert.deepEqual(
    filterAchievements(data.achievements, { ...filters, query: '钓鱼宗师·三' }).map(
      (item) => item.id,
    ),
    ids,
  )
  const edited = editAchievement(data, ids[0], true)
  assert.deepEqual(
    filterAchievements(edited.achievements, {
      ...filters,
      query: '钓鱼宗师·一',
      hideCompleted: true,
    }).map((item) => item.id),
    ids.slice(1),
  )
})

test('claiming rewards preserves completion filters and reward totals', () => {
  const data = editAchievement(createAchievementView(catalog), 100101, true)
  const claimed = data.achievements.map((item) =>
    item.status === 'completed'
      ? { ...item, status: 'reward_claimed' as const, hasGetReward: true }
      : item,
  )
  assert.deepEqual(summarize(claimed), summarize(data.achievements))
  assert.deepEqual(
    filterAchievements(claimed, { ...filters, status: 'finished' }).map((item) => item.id),
    filterAchievements(data.achievements, { ...filters, status: 'finished' }).map(
      (item) => item.id,
    ),
  )
  const summary = summarize(data.achievements)
  assert.equal(
    summary.completedAstrite + summary.incompleteAstrite + summary.unknownAstrite,
    summary.astrite,
  )
})

test('unknown progress and text are not fabricated', () => {
  const item = createCatalogAchievement(catalog.achievements.find((item) => item.id === 400205)!)
  assert.equal(progressRatio(item), 0)
  assert.equal(item.currentProgress, null)
  assert.equal(plainText(null), '')
  assert.equal(plainText('<color=#ffeeee>文字</>'), '文字')
  assert.equal(plainText('<script>alert(1)</script>'), '<script>alert(1)</script>')
})

test('progress-dependent exclusion is lifted when evidence is present', () => {
  const item = createCatalogAchievement(catalog.achievements.find((item) => item.id === 400205)!)
  assert.ok(exclusionReason(item))
  assert.equal(exclusionReason({ ...item, id: 999999 }), null)
  assert.equal(exclusionReason({ ...item, currentProgress: 0, maxProgress: 1 }), null)
  assert.equal(exclusionReason({ ...item, status: 'completed', finishTimeRaw: 123 }), null)
  assert.equal(exclusionReason({ ...item, visibleForAccount: true }), null)
  assert.equal(
    filterAchievements(
      [{ ...item, currentProgress: 0, maxProgress: 1, status: 'in_progress' }],
      filters,
    ).length,
    1,
  )
  assert.equal(summarize([{ ...item, id: 999999 }]).unknown, 1)
  assert.ok(!createAchievementView(catalog).achievements.some((item) => item.id === 400205))
})

test('title exclusion removes the definition from the view hierarchy and totals', () => {
  const item = createCatalogAchievement(catalog.achievements.find((item) => item.id === 201196)!)
  const data = createAchievementView(catalog)
  assert.ok(exclusionReason(item))
  assert.equal(filterAchievements([item], filters).length, 0)
  assert.equal(summarize([item]).astrite, 0)
  assert.ok(!data.achievements.some((entry) => entry.id === item.id))
  assert.ok(
    data.categories.every((category) =>
      category.groups.every((group) => !group.achievementIds.includes(item.id)),
    ),
  )
  assert.equal(exclusionReason({ ...item, id: 999999 }), null)
  const restored = { ...item, texts: { ...item.texts, 'zh-Hans': { title: '正式成就' } } }
  assert.equal(exclusionReason(restored), null)
  assert.equal(filterAchievements([restored], filters).length, 1)
})
