import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readCatalog } from '#root/build/public-catalog.ts'
import { buildQuestCatalog } from '#root/build/quest-catalog.ts'
import { featuredQuestRewards, filterQuests } from '#src/features/quests/list.ts'
import { decodeQuestShare } from '#src/features/quests/progress.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { imageCdnRoot, imageUrl } from '#src/lib/image-cdn.ts'
import { webpUrlSchema } from '#src/features/echo-map/domain/schema.ts'

const catalog = await buildQuestCatalog(await readCatalog())
const byId = new Map(catalog.quests.map((q) => [q.id, q]))

test('shares from the 500-quest catalog preserve both neighbors of the retired duel', () => {
  // Encoded with 181750000, 181750007 and 181750011 checked in the previous catalog.
  const share = decodeQuestShare(
    '1.0Pxl68tdADAFFgz',
    catalog.quests.map((q) => q.id),
  )
  assert.deepEqual(share.ids, [181750000, 181750011])
  assert.equal(share.uid, '987654321')
})

test('quest bundle omits regions and preserves prerequisites and distinct reward previews', () => {
  assert(!('regions' in catalog))
  for (const q of catalog.quests) {
    assert(!('region' in q))
    for (const id of q.pre) assert(id !== q.id && byId.has(id))
  }
  assert.equal(byId.get(120000002)?.astrite, 200)
  assert.equal(byId.get(189700001)?.astrite, 20)
  assert.equal(byId.get(189700001)?.alternative, true)
  assert.equal(byId.get(303000000)?.stepPre?.length, 5)
  assert.deepEqual(byId.get(297750001)?.pre, [297750000])
  assert.equal(byId.get(178000000)?.opens?.estimated, false)
  assert.equal(byId.get(150750003)?.opens?.estimated, true)
})
test('quest previews highlight Astrite and all three convene tides without changing their quantities', () => {
  const featured = [3, 50001, 50002, 50005].map((id, index) => ({ id, quantity: index + 1 }))
  const ordinary = byId.get(11900018)!.rewards
  assert.deepEqual(featuredQuestRewards(ordinary), [])
  assert.deepEqual(featuredQuestRewards([...ordinary, ...featured]), featured)
  assert.deepEqual(featuredQuestRewards(byId.get(303000000)!.rewards), [{ id: 50001, quantity: 1 }])
})
test('quest bundle contains only referenced items and their localized names and icons', () => {
  const ids = new Set(catalog.quests.flatMap((q) => q.rewards.map((r) => r.id)))
  assert.deepEqual(new Set(Object.keys(catalog.items).map(Number)), ids)
  for (const id of ids) {
    const item = catalog.items[id]
    for (const lang of Object.values(contentLanguageCodes))
      assert(item.names[lang]?.trim(), lang + ' ' + id)
    const url = webpUrlSchema.parse(item.iconUrl)
    assert.equal(imageUrl(url, 'zh-CN', 'icons'), url)
    assert.equal(imageUrl(url, 'en', 'icons'), imageCdnRoot + 'icons/' + url.split('/').at(-1))
  }
  assert.equal(catalog.items[80893035].names['zh-Hans'], '深黄方块')
  assert.equal(catalog.items[80893035].names.en, 'Amber Square')
  assert.equal(catalog.items[82000016].names['zh-Hans'], '丹心明玉')
})
test('quest rows keep sidebar and prerequisite order when selecting a single kind', () => {
  const filters = {
    hideCompleted: true,
    stars: false,
    query: '',
    kind: '',
    versions: [],
  }
  const list = filterQuests(catalog, filters, new Set(), 'zh-Hans')
  const filtered = filterQuests(
    catalog,
    { ...filters, stars: true },
    new Set([297750000]),
    'zh-Hans',
  )
  const kinds = [...list.kindLabels.keys()].map(Number)
  for (const result of [list, filtered]) {
    assert.deepEqual(
      [...result.sections.keys()],
      kinds.filter((id) => result.sections.has(id)),
    )
    for (const [kind, items] of result.sections) {
      assert(items.every((q) => q.kind === kind))
      const positions = new Map(items.map((q, index) => [q.id, index]))
      for (const [index, q] of items.entries())
        for (const id of [...q.pre, ...(q.stepPre ?? [])]) {
          const pre = positions.get(id)
          if (pre !== undefined) assert(pre < index, id + ' before ' + q.id)
        }
    }
  }
  for (const kind of kinds) {
    const result = filterQuests(catalog, { ...filters, kind: String(kind) }, new Set(), 'zh-Hans')
    assert.deepEqual([...result.sections.keys()], [kind])
    assert.deepEqual(result.sections.get(kind), list.sections.get(kind))
  }
  const side = filterQuests(catalog, { ...filters, kind: '2' }, new Set(), 'zh-Hans')
  const branch = side.chains.get(11900018)!
  assert.equal(branch.type, 'related')
  assert.equal(branch.members.length, 8)
  assert.equal(branch.members[0].id, 11900018)
  for (const q of branch.members.slice(1)) assert.deepEqual(side.lines.get(q.id)?.drawn, [11900018])
  const area = filterQuests(catalog, { ...filters, query: '新联邦' }, new Set(), 'zh-Hans')
  assert.equal(area.sections.size, 0)
  const remaining = filterQuests(
    catalog,
    { ...filters, kind: '2' },
    new Set(catalog.quests.filter((q) => q.version < '2.0').map((q) => q.id)),
    'zh-Hans',
  )
  assert.equal(remaining.sections.get(2)?.[0].version, '2.0')
  assert.deepEqual(byId.get(297750000)!.pre, [298750001])
  const match = filterQuests(catalog, { ...filters, query: '天堂日后' }, new Set(), 'zh-Hans')
  assert.deepEqual(
    match.sections.get(2)?.map((q) => q.id),
    [297750001],
  )
  assert.equal(match.chains.size, 0)
})
test('quest search matches numbers in titles but ignores IDs even when a translation is missing', () => {
  const quest = byId.get(297750001)!
  const data = {
    ...catalog,
    quests: [{ ...quest, names: { ...quest.names, en: null, 'zh-Hans': '第8章' } }],
  }
  const search = (query: string) =>
    filterQuests(
      data,
      { query, hideCompleted: true, stars: false, kind: '', versions: [] },
      new Set(),
      'en',
    )
  assert.equal(search('1').sections.size, 0)
  assert.equal(search('297750001').sections.size, 0)
  assert.equal(search('8').sections.get(quest.kind)?.[0].id, quest.id)
})
test('story order follows the tree across regions and only connects direct prerequisites', () => {
  const filters = {
    hideCompleted: true,
    stars: false,
    query: '',
    kind: '1',
    versions: [],
  }
  const list = filterQuests(catalog, filters, new Set(), 'zh-Hans')
  assert.equal(catalog.storyOrder.length, 56)
  assert.deepEqual(
    new Set(catalog.storyOrder),
    new Set(catalog.quests.filter((q) => q.kind === 1).map((q) => q.id)),
  )
  assert.deepEqual(
    list.sections.get(1)?.map((q) => q.id),
    catalog.storyOrder,
  )
  assert.deepEqual(
    catalog.storyOrder.slice(29, 35),
    [158800019, 175000000, 880000044, 165000004, 915700000, 915000001],
  )
  assert.equal(list.chains.size, 0)
  assert.deepEqual(list.lines.get(880000013)?.drawn, [140000004])
  assert.deepEqual(list.lines.get(880000044)?.drawn, [])
  assert.deepEqual(list.lines.get(915700000)?.drawn, [165000004])
  const skipped = filterQuests(catalog, filters, new Set([165000004]), 'zh-Hans')
  assert.deepEqual(skipped.lines.get(915700000)?.drawn, [])
  assert.equal(skipped.lines.get(880000044)?.down, false)
  const overview = filterQuests(catalog, { ...filters, kind: '' }, new Set(), 'zh-Hans')
  assert.deepEqual(overview.sections.get(1), list.sections.get(1))
})

test('branches represent real forks, merges, commissions and parallel multi-step paths', () => {
  const select = (ids: number[]) =>
    filterQuests(
      catalog,
      { hideCompleted: true, stars: false, query: '', kind: '', versions: [] },
      new Set(ids),
      'zh-Hans',
    )
  const list = select([])
  for (const id of [146700001, 146700002, 146700003, 181700022, 189700017]) {
    assert.deepEqual(byId.get(id)?.pre, [])
    assert.deepEqual(byId.get(id)?.stepPre, [146700000])
    assert.deepEqual(list.lines.get(id)?.drawn, [146700000])
  }
  assert.deepEqual(list.lines.get(298750002)?.drawn, [298750001])
  assert.deepEqual(list.lines.get(211850001)?.drawn, [211850000])
  assert.deepEqual(
    list.chains.get(303000000)?.members.map((q) => q.id),
    [938000000, 938000001, 938000002, 938000003, 938000004, 303000000],
  )
  assert.deepEqual(list.lines.get(135000009)?.drawn.toSorted(), [135000007, 135000008])
  assert.deepEqual(list.lines.get(303000000)?.drawn.toSorted(), byId.get(303000000)?.stepPre)
  assert.deepEqual(list.lines.get(189800003)?.drawn.toSorted(), [189800002, 189800006])
  for (let i = 0; i < 4; i++) {
    const first = 184850004 + i
    const last = 184850000 + i
    assert.deepEqual(list.lines.get(first)?.drawn, [211850000])
    assert(list.lines.get(first)?.branch?.tick)
    assert.deepEqual(list.lines.get(last)?.drawn, [first])
    assert(!list.lines.get(last)?.branch?.tick)
  }
  const partial = select([146000000, 146900002])
  assert.deepEqual(
    partial.lines.get(146900005)?.drawn.toSorted(),
    [146900001, 146900003, 146900004],
  )
  assert(!partial.lines.get(146900001)?.branch?.up)
  for (const result of [list, partial, select([146900005, 189800002, 184850004])]) {
    for (const [id, line] of result.lines) {
      const q = byId.get(id)!
      for (const parent of line.drawn) {
        assert(q.pre.includes(parent) || q.stepPre?.includes(parent))
        assert(!result.done.has(parent))
      }
    }
  }
})

test('chains stay together across rewards and keep their topology when filtered', () => {
  const filters = {
    hideCompleted: true,
    stars: false,
    query: '',
    kind: '',
    versions: [],
  }
  const all = filterQuests(catalog, filters, new Set(), 'zh-Hans')
  const groups = [...new Set(all.chains.values())]
  assert.equal(groups.filter((g) => g.type === 'stages').length, 32)
  assert.equal(groups.filter((g) => g.type === 'related').length, 14)
  assert.equal(all.chains.size, 169)
  for (const { members } of groups) {
    const first = members[0]
    const section = all.sections.get(first.kind)!
    const start = section.indexOf(first)
    assert.deepEqual(section.slice(start, start + members.length), members)
    assert(members.every((q) => q.kind === first.kind))
  }
  const pair = [297750000, 297750001]
  const side = all.sections.get(2)!.map((q) => q.id)
  assert.equal(side.indexOf(pair[1]), side.indexOf(pair[0]) + 1)
  assert.deepEqual(
    all.chains.get(pair[0])?.members.map((q) => q.id),
    pair,
  )
  assert.equal(all.chains.get(pair[0])?.type, 'stages')
  const pending = filterQuests(catalog, filters, new Set([pair[0]]), 'zh-Hans')
  assert.equal(pending.chains.has(pair[1]), false)
  assert(pending.sections.get(2)!.some((q) => q.id === pair[1]))
  const branch = all.chains.get(146000000)!
  assert.equal(branch.type, 'related')
  assert.deepEqual(
    branch.members.filter((q) => all.lines.get(q.id)?.branch).map((q) => q.id),
    [146900001, 146900002, 146900003, 146900004],
  )
  assert.deepEqual(
    branch.members.map((q) => q.id),
    [146000000, 146900001, 146900002, 146900003, 146900004, 146900005],
  )
  const selection = filterQuests(catalog, { ...filters, query: '照龙映珠' }, new Set(), 'zh-Hans')
  assert.deepEqual(selection.lines.get(146900005)?.drawn, [])
  assert.deepEqual(all.lines.get(146900005)?.drawn.toSorted(), byId.get(146900005)?.pre)
  assert.equal(selection.chains.get(146000000)?.type, 'related')
  assert.deepEqual(
    selection.chains.get(146000000)?.members.map((q) => q.id),
    [146000000, 146900005],
  )
})
test('quest order follows release and prerequisites independently of rewards', () => {
  const filters = {
    hideCompleted: true,
    stars: false,
    query: '',
    kind: '',
    versions: [],
  }
  const all = filterQuests(catalog, filters, new Set(), 'zh-Hans')
  const village = [133900005, 133900006, 133900007, 133900008, 161000000, 109850000]
  assert.deepEqual(
    all.chains.get(village[0])?.members.map((q) => q.id),
    village,
  )
  const filtered = filterQuests(catalog, { ...filters, stars: true }, new Set(), 'zh-Hans')
  assert.deepEqual(
    filtered.chains.get(133900008)?.members.map((q) => q.id),
    village.slice(3),
  )
  const order = (result: typeof all) => [...result.sections.values()].flat().map((q) => q.id)
  const changed = { ...catalog, quests: catalog.quests.map((q) => ({ ...q, astrite: q.id })) }
  assert.deepEqual(order(filterQuests(changed, filters, new Set(), 'zh-Hans')), order(all))
  for (const items of all.sections.values()) {
    const heads = items.filter(
      (q) => !all.chains.has(q.id) || all.chains.get(q.id)?.members[0] === q,
    )
    for (const [i, q] of heads.entries()) {
      const previous = heads[i - 1]
      if (previous) assert(previous.version.localeCompare(q.version, 'en', { numeric: true }) <= 0)
    }
  }
})
test('every filter preserves the full order even after hiding a chain or series head', () => {
  const filters = { hideCompleted: true, stars: false, query: '', kind: '', versions: [] }
  const all = filterQuests(catalog, filters, new Set(), 'zh-Hans')
  const order = (result: typeof all) => [...result.sections.values()].flat().map((q) => q.id)
  const ids = order(all)
  assert.deepEqual(
    ids.toSorted((a, b) => a - b),
    catalog.quests.map((q) => q.id),
  )
  for (const { members } of new Set(all.chains.values())) {
    const first = members[0].id
    const result = filterQuests(catalog, filters, new Set([first]), 'zh-Hans')
    assert.deepEqual(
      order(result),
      ids.filter((id) => id !== first),
    )
  }
  const done = new Set([310000016, 106800002, 133900005, 146700000, 298750001])
  for (const selection of [
    { stars: true },
    { kind: '2', stars: true },
    { query: '中曲台地' },
    { query: '快递员' },
    { query: '不思议怪谈' },
    { versions: ['1.0', '3.3', '4.0'] },
    ...[...all.versionCounts.keys()].map((version) => ({ versions: [version] })),
  ]) {
    const current = order(filterQuests(catalog, { ...filters, ...selection }, done, 'zh-Hans'))
    const visible = new Set(current)
    assert(current.length > 0 && current.every((id) => !done.has(id)))
    assert.deepEqual(
      current,
      ids.filter((id) => visible.has(id)),
    )
  }
})
test('independent series follow gameplay numbers, area sort indices and NPC encounters', () => {
  const filters = { hideCompleted: false, stars: false, query: '', kind: '', versions: [] }
  const select = (query: string, lang = 'zh-Hans') => {
    const list = filterQuests(catalog, { ...filters, query }, new Set(), lang)
    assert.equal(list.chains.size, 0)
    return [...list.sections.values()].flat().map((q) => q.id)
  }
  assert.deepEqual(select('雾隐阁·'), [188750003, 188750001, 188750002, 188750000, 188750004])
  assert.deepEqual(
    select('古今多少故事·'),
    [
      106800002, 106800003, 106800005, 106800000, 106800007, 106800001, 106800004, 106800006,
      106900010, 106900012, 106900005, 106900007, 106900004, 106900009, 106900008, 106900006,
      166850000,
    ],
  )
  for (const lang of Object.values(contentLanguageCodes))
    assert.deepEqual(
      select('快递员', lang),
      [
        310000016, 310000019, 310000024, 310000027, 310000017, 310000022, 310000023, 310000025,
        310000030, 310000018, 310000020, 310000028, 310000029,
      ],
    )
})
test('sidebar progress is account-wide while the list respects type and other filters', () => {
  const filters = {
    hideCompleted: true,
    stars: false,
    query: '',
    kind: '11',
    versions: [],
  }
  const done = new Set([106000003, 297750000])
  const list = filterQuests(catalog, filters, done, 'zh-Hans')
  assert.deepEqual([...list.kindLabels.keys()], ['1', '2', '9', '10', '7', '17', '16', '3', '11'])
  assert.deepEqual(list.summary, {
    total: 499,
    finished: 2,
    astrite: 16150,
    completedAstrite: 30,
    hidden: 19,
    completedHidden: 1,
  })
  assert.deepEqual(list.kindProgress.get('11'), { finished: 1, total: 19 })
  assert.deepEqual(list.kindProgress.get('2'), { finished: 1, total: 270 })
  assert.equal(list.sections.get(11)?.length, 18)
  const all = filterQuests(catalog, { ...filters, hideCompleted: false }, done, 'zh-Hans')
  assert.deepEqual(all.kindProgress, list.kindProgress)
  assert.equal(all.sections.get(11)?.length, 19)
  const filtered = filterQuests(
    catalog,
    { ...filters, stars: true, query: '天堂之日', versions: ['4.0'] },
    done,
    'zh-Hans',
  )
  assert.equal(filtered.sections.size, 0)
  assert.deepEqual(filtered.kindProgress, list.kindProgress)
  assert.deepEqual([...filtered.kindLabels.keys()], [...list.kindLabels.keys()])
})

test('hidden rewards count each courier once and keep achievement rewards separate', () => {
  const filters = { hideCompleted: false, stars: true, query: '', kind: '11', versions: [] }
  const list = filterQuests(catalog, filters, new Set(), 'zh-Hans')
  assert.equal(list.sections.get(11)?.filter((q) => q.astrite > 0).length, 17)
  assert.equal(list.stars, 190)
  assert.deepEqual(list.linked, { total: 15, earned: 0 })
  assert.equal(byId.get(115750001)?.astrite, 20)
  assert.equal(byId.get(133900000)?.astrite, 10)
  assert.equal(byId.get(147700002)?.astrite, 20)
  assert.equal(byId.get(299750001)?.astrite, 10)
  assert.deepEqual(byId.get(147700002)?.achievementUnits, [100394])
  assert.deepEqual(byId.get(299750001)?.achievementUnits, [200904])
  assert.deepEqual(byId.get(320700001)?.achievementUnits, [200709])
  assert.equal(byId.get(320700001)?.astrite, 0)
  assert.equal(list.sections.get(11)?.length, 18)
  const couriers = filterQuests(
    catalog,
    { ...filters, query: '快递员', hideCompleted: true },
    new Set([310000016]),
    'zh-Hans',
  )
  assert.equal(couriers.sections.get(11)?.length, 12)
  assert.equal(couriers.stars, 120)
  assert.equal(couriers.summary.completedAstrite, 10)
})

test('couriers share a series, with distinct localized encounters and no invented dependencies', () => {
  const couriers = catalog.quests.filter((q) => q.series === 'couriers')
  assert.equal(couriers.length, 13)
  assert.equal(
    couriers.reduce((total, q) => total + q.astrite, 0),
    130,
  )
  for (const lang of Object.values(contentLanguageCodes)) {
    const labels = couriers.map((q) => {
      assert.equal(q.kind, 11)
      assert(!q.pre.some((id) => byId.get(id)?.series === 'couriers'))
      const info = q.courier?.[lang]
      assert(info?.npc && info.area, lang + ' ' + q.id)
      return [info.npc, info.area, info.action].join('/')
    })
    assert.equal(new Set(labels).size, 13, lang)
  }
  assert.equal(couriers.filter((q) => q.courier?.['zh-Hans'].action).length, 6)
})

test('linked Astrite matches the filter without inflating direct rewards or marking achievements', () => {
  const filters = {
    hideCompleted: false,
    stars: true,
    query: '悠然一日',
    kind: '',
    versions: [],
  }
  const list = filterQuests(catalog, filters, new Set([164750000]), 'zh-Hans')
  assert.equal(list.sections.get(byId.get(164750000)!.kind)?.[0].id, 164750000)
  assert.equal(list.stars, 0)
  assert.equal(list.summary.completedAstrite, 0)
  assert.deepEqual(list.linked, { total: 5, earned: 0 })
  assert.equal(list.units.get(200749)?.members[0].type, 'completion')
  assert.equal(list.units.get(200912)?.members[0].type, 'step')
  assert.equal(list.units.get(200801)?.members[0].type, 'any')
  assert.equal(byId.get(120000002)?.achievementUnits.filter((id) => id === 200801).length, 1)
})

test('shared and exclusive rewards count once with account-specific outcomes', () => {
  const select = (query: string, completed: number[]) =>
    filterQuests(
      catalog,
      { hideCompleted: false, stars: true, query, kind: '', versions: [] },
      new Set(),
      'zh-Hans',
      new Set(completed),
    )
  const towers = select('高塔的幽影', [100305])
  assert.equal([...towers.sections.values()].flat().length, 3)
  assert.deepEqual(towers.units.get(100305)?.questIds, [142000005, 142000007, 142000008])
  assert.deepEqual(towers.linked, { total: 5, earned: 5 })
  assert.deepEqual(select('回声冠塔', []).linked, { total: 5, earned: 0 })
  const choice = select('来自雪白深处', [200729])
  assert.deepEqual(choice.linked, { total: 5, earned: 5 })
  assert.equal(choice.achievementStars.get(162750012), 5)
  assert.equal(choice.done.size, 0)
  assert.deepEqual(
    choice.units.get(200732)?.members.map((m) => m.id),
    [200732, 200733],
  )
  assert.equal(choice.units.get(200732)?.members[0].type, 'all')
  assert.equal([...choice.units.values()].filter((u) => u.members.length === 2).length, 5)
  assert.deepEqual(select('', []).linked, { total: 1760, earned: 0 })
  assert(!byId.has(263750006))
  assert.deepEqual(select('', [200813]).linked, { total: 1760, earned: 0 })
})
test('upcoming quests stay in the unfinished list and filters never change global progress', () => {
  const filters = {
    hideCompleted: true,
    stars: true,
    query: '',
    kind: '2',
    versions: ['4.0'],
  }
  const list = filterQuests(catalog, filters, new Set([139000025]), 'zh-Hans')
  assert.equal(list.summary.finished, 1)
  assert(list.sections.get(2)?.some((q) => q.id === 150750003))
  const done = filterQuests(catalog, filters, new Set([139000025, 150750003]), 'zh-Hans')
  assert.equal(done.summary.finished, 2)
  assert(!done.sections.get(2)?.some((q) => q.id === 150750003))
  assert.equal(list.stars - done.stars, 10)
})
