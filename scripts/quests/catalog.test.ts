import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { appLanguages, contentLanguageCodes } from '#src/i18n/resources.ts'
import { type collectQuests, mainStoryOrder, questVersions } from './collect.ts'
import type { ItemCatalog } from '../items/collect.ts'
import { webpUrlSchema } from '#src/features/echo-map/domain/schema.ts'
import { assets } from '../echo-map/lib/images.ts'
import { echoTextures, iconKey } from '../items/icons.ts'
import { gameCatalog } from '#src/features/echo-map/data/static-data.ts'

const catalog: Awaited<ReturnType<typeof collectQuests>> = JSON.parse(
  readFileSync('data/quest-catalog.json', 'utf8'),
)
const quests = new Map(catalog.quests.map((q) => [q.id, q]))

test('item icons share one published WebP per hash and reuse map portraits', () => {
  const items: ItemCatalog = JSON.parse(readFileSync('data/item-catalog.json', 'utf8'))
  const keys = echoTextures(gameCatalog.echoes)
  const byHash = new Map<string, string>()
  const byUrl = new Map<string, string>()
  const urls = new Set<string>()
  for (const item of Object.values(items.items)) {
    if (!item.iconUrl) continue
    assert(item.icon)
    const url = webpUrlSchema.parse(item.iconUrl)
    const asset = assets[iconKey(item.icon, keys)]
    assert.equal(asset.url, url)
    assert.equal(byHash.get(asset.sha256) ?? url, url)
    assert.equal(byUrl.get(url) ?? asset.sha256, asset.sha256)
    byHash.set(asset.sha256, url)
    byUrl.set(url, asset.sha256)
    urls.add(url)
  }
  for (const echo of gameCatalog.echoes) assert(urls.has(echo.iconUrl), echo.id)
})
const groups = new Map(catalog.permanentGroups.map((g) => [g.id, g]))
test('raw permanent quest groups retain localized region attribution', () => {
  const regions = new Map(catalog.regions.map((r) => [r.id, r.texts]))
  for (const group of groups.values()) {
    assert(group.displayRegionId)
    for (const lang of Object.values(contentLanguageCodes))
      assert(regions.get(group.displayRegionId)?.[lang].title, lang + ' ' + group.id)
  }
  for (const id of [297750000, 297750001, 150750006, 285750000])
    assert.equal(groups.get(id)?.displayRegionId, 4000)
  assert.equal(groups.get(318850000)?.displayRegionId, 11)
  assert.equal(groups.get(147000006)?.displayRegionId, 44)
  assert.equal(groups.get(181700017)?.displayRegionId, 36101)
  assert.equal(groups.get(106000005)?.displayRegionId, 39)
})

const ids = catalog.permanentGroups.flatMap((g) => [...g.requiredIds, ...g.alternativeIds])
const achievements = new Set<number>(
  JSON.parse(readFileSync('data/achievement-catalog.json', 'utf8')).achievements.map(
    (a: { id: number }) => a.id,
  ),
)

test('story traversal follows links through interludes and skips repeated parts', () => {
  const tree = [
    { Id: 200, QuestType: 1, QuestArray: [4], PreNode: [], NextNode: 0 },
    { Id: 100, QuestType: 1, QuestArray: [1, 2], PreNode: [], NextNode: 120 },
    { Id: 110, QuestType: 1, QuestArray: [3], PreNode: [120], NextNode: 0 },
    { Id: 120, QuestType: 1, QuestArray: [2, 5], PreNode: [100], NextNode: 110 },
  ]
  const groups = [
    { id: 1, requiredIds: [1, 2] },
    { id: 3, requiredIds: [3] },
    { id: 4, requiredIds: [4] },
    { id: 5, requiredIds: [5] },
  ]
  assert.deepEqual(mainStoryOrder(tree, groups), [1, 5, 3, 4])
  assert.throws(() => mainStoryOrder(tree.slice(1), groups), /Incomplete main story/)
})

test('quest versions preserve first appearances and only date new IDs with the release', () => {
  const versionFor = questVersions([{ id: 1, version: '1.2' }], '4.1.8')
  assert.equal(versionFor(1), '1.2')
  assert.equal(versionFor(2), '4.1')
  assert.throws(() => questVersions([], '4.1.8'), /history/)
  assert.match(catalog.gameDataVersion, /^\d+\.\d+\.\d+$/)
  for (const q of quests.values()) assert.match(q.version, /^\d+\.\d+$/)
  assert.equal(quests.get(139000025)?.version, '1.0')
  assert.equal(quests.get(106900004)?.version, '2.0')
  assert.equal(quests.get(178000000)?.version, '4.0')
})

test('catalog contains unique source rows and resolved quest, item and achievement references', () => {
  assert.equal(catalog.count, catalog.quests.length)
  assert.equal(quests.size, catalog.count)
  const itemCatalog: ItemCatalog = JSON.parse(readFileSync('data/item-catalog.json', 'utf8'))
  assert.equal(itemCatalog.revision, catalog.revision)
  assert.equal(itemCatalog.count, Object.keys(itemCatalog.items).length)
  assert.deepEqual(itemCatalog.languages, Object.values(contentLanguageCodes))
  for (const q of quests.values()) {
    for (const c of q.conditions) {
      const id = c.PreQuest ?? c.PreChildQuest?.QuestId
      if (id !== undefined) assert(quests.has(id))
    }
    for (const r of q.rewards) {
      assert(Number.isSafeInteger(r.itemId) && r.itemId > 0)
      const item = itemCatalog.items[r.itemId]
      assert(item?.iconUrl, 'Unknown reward or icon ' + r.itemId)
      for (const lang of itemCatalog.languages)
        assert(item.names[lang]?.trim(), 'Missing reward name ' + lang + ' ' + r.itemId)
    }
    for (const id of [
      ...q.completionAchievementIds,
      ...q.stepAchievementIds,
      ...(q.branchAchievementIds ?? []),
    ])
      assert(achievements.has(id))
    assert.equal(
      q.astrite,
      q.rewards.length
        ? q.rewards.filter((r) => r.itemId === 3).reduce((sum, r) => sum + r.quantity, 0)
        : null,
    )
    assert.deepEqual(Object.keys(q.texts), catalog.languages)
  }
  assert.equal(quests.get(297750000)?.astrite, 30)
  assert.equal(quests.get(181700017)?.astrite, 0)
  assert.equal(quests.get(106900004)?.astrite, null)
})

test('compound conditions retain node IDs, alternatives and non-quest predicates', () => {
  const conditions = new Map(catalog.compoundAchievements.map((a) => [a.id, a]))
  const tower = conditions.get(100305)!
  assert.equal(tower.relation, 'all')
  assert.deepEqual(
    tower.conditions.map((c) => c.params.QuestNodeId),
    ['20', '14', '17'],
  )
  assert.equal(conditions.get(200801)?.relation, 'any')
  assert.equal(
    conditions.get(200732)?.conditions.find((c) => c.type === 'VarDefineInt')?.params.VDValueInt,
    '1',
  )
  assert(!quests.get(162800000)?.completionAchievementIds.includes(200732))
  assert.deepEqual(quests.get(263750006)?.branchAchievementIds, [200812, 200813])
  assert.deepEqual(quests.get(194750002)?.branchAchievementIds, [200723])
  assert.deepEqual(quests.get(194750010)?.branchAchievementIds, [200722])
})

test('permanent entries have distinct members and translated game titles', () => {
  assert.equal(groups.size, catalog.permanentGroups.length)
  assert.equal(new Set(ids).size, ids.length)
  for (const g of groups.values()) {
    assert([...g.requiredIds, ...g.alternativeIds].includes(g.id))
    const q = quests.get(g.id)!
    if (g.relatedAchievementIds)
      for (const id of g.relatedAchievementIds) assert(achievements.has(id))
    for (const lang of appLanguages)
      assert(q.texts[contentLanguageCodes[lang]].title, lang + ' ' + g.id)
  }
  for (const id of ids) {
    const q = quests.get(id)!
    assert(![4, 14, 15, 100].includes(q.typeId))
    assert.notEqual(q.distributeType, 'Daily')
    assert(!q.conditions.some((c) => c.Type === 'OpenDate' && c.OpenType === 'InTimeRange'))
  }
  assert(quests.has(298750003) && !ids.includes(298750003))
  assert(quests.has(165750013) && !ids.includes(165750013))
})

test('only hidden quests with independent goals appear in the permanent catalog', () => {
  const hidden = ids.filter((id) => quests.get(id)?.typeId === 11)
  const couriers = [
    310000016, 310000017, 310000018, 310000019, 310000020, 310000022, 310000023, 310000024,
    310000025, 310000027, 310000028, 310000029, 310000030,
  ]
  assert.deepEqual(hidden, [
    106000003,
    115750001,
    133900000,
    147700002,
    181750007,
    299750001,
    ...couriers,
    320700001,
  ])
  for (const lang of Object.values(contentLanguageCodes)) {
    const names = hidden.map((id) => quests.get(id)!.texts[lang].title)
    assert.equal(new Set(names).size, hidden.length, lang)
    for (const name of names) assert(name && !/^(test|dnt|物流\d)/i.test(name), lang)
  }
  for (const id of couriers) {
    const q = quests.get(id)!
    assert.equal(q.dropId, 41116)
    assert(q.rewardNodeId)
    assert.equal(q.astrite, 10)
    assert.deepEqual(groups.get(id)?.requiredIds, [id])
  }
  assert.equal(quests.get(310000030)?.texts['zh-Hans'].title, '快递员 · 兴白 · 怨鸟泽')
  assert.equal(quests.get(310000019)?.texts['zh-Hans'].title, '快递员 · 荣安 · 中曲台地 · 交付')
  assert.equal(quests.get(147700002)?.texts['zh-Hans'].title, '终焉沉落乐歌')
  assert.equal(quests.get(147700002)?.texts.en.title, 'The Sunken Elegy')
  assert.equal(quests.get(299750001)?.texts.en.title, 'Help Ryder find "Tyler"')
  assert.equal(quests.get(320700001)?.texts['zh-Hans'].title, '只有风知道的答案')
  assert.equal(quests.get(320700001)?.dropId, 42227)
  assert.equal(quests.get(320700001)?.astrite, 0)
  for (const id of [
    120750000, 263750006, 194700008, 181750009, 135000010, 125000096, 165750016, 181850014,
    194750000, 194750002, 194750010, 263750000, 303750001,
  ]) {
    assert(quests.has(id))
    assert(!groups.has(id))
  }
})

test('routes, afterstories, release dates and partial quest prerequisites are preserved', () => {
  assert.deepEqual(groups.get(189700001)?.alternativeIds, [189700001, 181700012, 181700013])
  assert.deepEqual(groups.get(239850000)?.requiredIds, [239850000])
  assert.deepEqual(groups.get(239850000)?.alternativeIds, [256850001, 256850002])
  assert(groups.has(162750012) && !groups.has(162750013))
  assert.deepEqual(groups.get(178000000)?.requiredIds, [178000000, 178000005])
  assert(groups.has(150750003))
  assert(quests.get(150750003)?.conditions.some((c) => c.PreQuest === 150750001))
  for (const date of catalog.openDates)
    assert(quests.get(date.confirmedQuestId)?.conditions.some((c) => c.DateId === date.dateId))
  assert(
    quests
      .get(178000005)
      ?.conditions.some(
        (c) => c.PreChildQuest?.QuestId === 159000002 && c.PreChildQuest.ChildQuestId === 31,
      ),
  )
  assert(quests.get(285750000)?.stepAchievementIds.includes(200912))
  assert(!quests.get(285750000)?.completionAchievementIds.includes(200912))
})
