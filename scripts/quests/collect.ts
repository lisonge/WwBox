import { readFile, writeFile } from 'node:fs/promises'
import { format, resolveConfig } from 'prettier'
import { readTexts } from '../game-text.ts'
import { readResourceVersion } from '../achievements/version.ts'
import { gameRevision } from '../echo-map/lib/game-source.ts'
import { readGameTable } from '../echo-map/lib/local-resources.ts'
import { permanentGroups, type Activity } from './permanent.ts'
import { locateQuests, regionKeys } from './regions.ts'
import { courierLabels, hiddenQuest, hiddenTitle } from './hidden.ts'
import { collectQuestOrder } from './order.ts'

type QuestCondition = {
  Type: string
  PreQuest?: number
  PreChildQuest?: { QuestId: number; ChildQuestId: number }
  OpenType?: string
  DateId?: number
}
export type QuestRow = {
  QuestId: number
  Data: {
    Id: number
    Type: number
    SubType?: number
    RegionId: number
    DungeonId?: number
    ChapterId?: number
    TagId?: number
    Key: string
    TidName: string
    TidDesc: string
    IsHideInTaskList?: boolean
    DistributeType: string
    ActivityId?: number
    RewardId?: number
    Reference?: string[]
    ProvideType: { Type?: number; Conditions?: QuestCondition[] }
  }
}
type QuestType = { Id: number; MainId: number; QuestTypeName: string; IsShowInQuestPanel: boolean }
type Chapter = {
  Id: number
  ChapterNum: string
  SectionNum: string
  ActName: string
  ChapterName: string
}
export type Drop = { Id: number; DropPreview: { Key: number; Value: number }[] }
export type QuestNode = {
  Key: string
  Data: {
    Id: number
    Type: string
    ParentNodeId: number
    RewardId?: number
    TidTip?: string
    TrackTarget?: { TrackType?: { Locations?: unknown[]; EntityIds?: number[] } }
    Condition?: {
      Type: string
      LevelPlayIds?: number[]
      BvbChallengeId?: number
      AddOptions?: { EntityId?: number; Option: { Type: { Flow?: { FlowListName: string } } } }[]
      Condition?: { Conditions?: { Type: string; State?: number }[] }
    }
    FinishActions?: {
      Name: string
      Params: {
        VarLeft: { Keyword: string; Source: string }
        VarRight: { Value: number; Source: string }
        Result?: { Keyword: string; Source: string }
        Visible?: boolean
        EntityIds?: number[]
      }
    }[]
  }
}
type AchievementCatalog = {
  source: string
  gameDataVersion: string
  languages: string[]
  achievements: {
    id: number
    exclusiveGroupId?: number
    texts: Record<string, { description: string | null }>
  }[]
}
type Condition = {
  Id: number
  Type: string
  NeedNum: number
  LimitParams: { Key: string; Value: string }[]
}
type CompoundAchievement = {
  id: number
  relation: 'all' | 'any'
  conditions: { type: string; needNum: number; params: Record<string, string> }[]
}

// These descriptions refer to an interaction or a choice, not a whole-quest completion flag.
const associated = new Map<number, number[]>([
  [150750006, [201706]],
  [298750002, [400326]],
  [178000000, [201734, 201735]],
  // The choice occurs during the reply in part II, after the initial distress call.
  [189700007, [200710, 200711]],
])

async function achievementLinks(achievements: AchievementCatalog['achievements']) {
  const groups = new Map(
    (
      await readGameTable<{ Id: number; GroupId: number[]; Relation: number }>(
        'bin-conditiongroup',
        'BinData/condition/conditiongroup.json',
      )
    ).map((c) => [c.Id, c]),
  )
  const conditions = new Map(
    (await readGameTable<Condition>('bin-condition', 'BinData/condition/condition.json')).map(
      (c) => [c.Id, c],
    ),
  )
  const links = new Map<number, number[]>()
  const steps = new Map<number, number[]>()
  const descriptions = new Map<string, number[]>()
  const compound: CompoundAchievement[] = []
  const flags = new Map<string, number>()
  const achievementQuests = new Set<number>()
  const achievementPlays = new Set<number>()
  const achievementVars = new Set<string>()
  for (const { id, texts, exclusiveGroupId } of achievements) {
    const group = groups.get(101000000 + id)
    const entries = (group?.GroupId ?? []).map((key) => conditions.get(key)!)
    // Include compound predicates as overlap signals without promoting them to completion links.
    for (const c of entries) {
      for (const { Key, Value } of c.LimitParams) {
        if (Key === 'NewQuestId') achievementQuests.add(Number(Value))
        if (c.Type === 'LevelPlayComplete' && Key === 'LevelPlayId')
          achievementPlays.add(Number(Value))
        if (c.Type === 'VarDefineInt' && Key === 'VDName') achievementVars.add(Value)
      }
    }
    if (!entries.some((c) => c.Type === 'NewQuestState' || c.Type === 'NewQuestStepState')) {
      if (exclusiveGroupId && entries.length === 1 && entries[0].Type === 'VarDefineInt') {
        const params = Object.fromEntries(entries[0].LimitParams.map((p) => [p.Key, p.Value]))
        flags.set(params.VDName + ':' + params.VDValueInt, id)
      }
      const title = /^(?:完成|在)(?:纪闻|危行|伴星|潮汐|活动|奇谭)?任务「([^」]+)」/.exec(
        texts['zh-Hans'].description ?? '',
      )?.[1]
      if (title) descriptions.set(title, [...(descriptions.get(title) ?? []), id])
      continue
    }
    // Preserve the whole expression, including non-quest predicates such as choice flags.
    if (entries.length > 1) {
      if (group?.Relation !== 0 && group?.Relation !== 1)
        throw Error('Unknown achievement condition relation: ' + id)
      compound.push({
        id,
        relation: group.Relation === 0 ? 'all' : 'any',
        conditions: entries.map((c) => ({
          type: c.Type,
          needNum: c.NeedNum,
          params: Object.fromEntries(c.LimitParams.map((p) => [p.Key, p.Value])),
        })),
      })
      continue
    }
    const [c] = entries
    const params = new Map(c.LimitParams.map((p) => [p.Key, p.Value]))
    const questId = Number(params.get('NewQuestId'))
    if (!questId || (c.Type === 'NewQuestState' && params.get('State') !== '3')) continue
    const target = c.Type === 'NewQuestState' ? links : steps
    target.set(questId, [...(target.get(questId) ?? []), id])
  }
  // Some choices use separate quests to write the success and failure flags.
  const branches = new Map<number, number[]>()
  const nodes = await readGameTable<QuestNode>(
    'bin-questnodedata',
    'BinData/QuestNodeData/questnodedata.json',
  )
  for (const { Key, Data } of nodes) {
    const questId = parseInt(Key, 10)
    const condition = Data.Condition
    if (
      condition?.Type === 'CheckLevelPlay' &&
      condition.LevelPlayIds?.some((id) => achievementPlays.has(id))
    )
      achievementQuests.add(questId)
    for (const { Name, Params } of Data.FinishActions ?? []) {
      // Reading an earlier choice in a condition does not award that achievement.
      const dest =
        Name === 'SetVar' ? Params.VarLeft : Name === 'CalculateVar' ? Params.Result : undefined
      if (dest?.Source === 'Global' && achievementVars.has(dest.Keyword))
        achievementQuests.add(questId)
      if (
        Name !== 'SetVar' ||
        Params.VarLeft.Source !== 'Global' ||
        Params.VarRight.Source !== 'Constant'
      )
        continue
      const id = flags.get(Params.VarLeft.Keyword + ':' + Params.VarRight.Value)
      if (id) branches.set(questId, [...(branches.get(questId) ?? []), id])
    }
  }
  return { links, steps, descriptions, compound, branches, nodes, achievementQuests }
}

const filepath = 'data/quest-catalog.json'

type TreeNode = {
  Id: number
  QuestType: number
  QuestArray: number[]
  PreNode: number[]
  NextNode: number
}

// Chapter roots are numbered in story order. Within a chapter, follow the game's
// links: interludes can have higher IDs than the acts that follow them.
export function mainStoryOrder(tree: TreeNode[], groups: { id: number; requiredIds: number[] }[]) {
  const nodes = new Map(tree.filter((n) => n.QuestType === 1).map((n) => [n.Id, n]))
  const owners = new Map(groups.flatMap((g) => g.requiredIds.map((id) => [id, g.id] as const)))
  const roots = [...nodes.values()].filter((n) => !n.PreNode.length).sort((a, b) => a.Id - b.Id)
  const order = new Set<number>()
  const visited = new Set<number>()
  for (const root of roots) {
    for (let id = root.Id; id;) {
      const node = nodes.get(id)
      if (!node || visited.has(id)) throw Error('Invalid main story node: ' + id)
      visited.add(id)
      // A multipart quest can appear in several consecutive tree nodes.
      for (const part of node.QuestArray) {
        const owner = owners.get(part)
        if (owner !== undefined) order.add(owner)
      }
      id = node.NextNode
    }
  }
  if (visited.size !== nodes.size || order.size !== groups.length)
    throw Error('Incomplete main story traversal')
  return [...order]
}

// Versions track the first release containing the quest ID, independently of its unlock date.
export function questVersions(
  previous: { id: number; version: string }[],
  gameDataVersion: string,
) {
  if (!previous.length || previous.some((q) => !/^\d+\.\d+$/.test(q.version)))
    throw Error('Missing quest version history')
  const history = new Map(previous.map((q) => [q.id, q.version]))
  const release = gameDataVersion.split('.').slice(0, 2).join('.')
  return (id: number) => history.get(id) ?? release
}

export async function collectQuests() {
  const achievementCatalog: AchievementCatalog = JSON.parse(
    await readFile('data/achievement-catalog.json', 'utf8'),
  )
  const { languages, achievements } = achievementCatalog
  const previous = JSON.parse(await readFile(filepath, 'utf8'))
  const gameDataVersion = achievementCatalog.source.endsWith('/' + gameRevision)
    ? achievementCatalog.gameDataVersion
    : await readResourceVersion()
  const versionFor = questVersions(previous.quests, gameDataVersion)
  const [
    rows,
    types,
    chapters,
    tree,
    packages,
    activities,
    challenges,
    { links, steps, descriptions, compound, branches, nodes, achievementQuests },
  ] = await Promise.all([
    readGameTable<QuestRow>('bin-questdata', 'BinData/QuestData/questdata.json'),
    readGameTable<QuestType>('bin-questtype', 'BinData/questtype/questtype.json'),
    readGameTable<Chapter>('bin-questchapter', 'BinData/quest_chapter/questchapter.json'),
    readGameTable<TreeNode>('bin-questtreenode', 'BinData/QuestTree/questtreenode.json'),
    readGameTable<Drop>('bin-droppackage', 'BinData/drop/droppackage.json'),
    readGameTable<Activity>('bin-activity', 'BinData/activity/activity.json'),
    readGameTable<{ Id: number; FirstPassDropId: number; ActivityId: number }>(
      'bin-phantombattlechallenge',
      'BinData/PhantomBattle/phantombattlechallenge.json',
    ),
    achievementLinks(achievements),
  ])
  const drops = new Map(packages.map((p) => [p.Id, p.DropPreview]))
  const treeNodes = new Map<number, number[]>()
  for (const node of tree)
    for (const id of node.QuestArray) treeNodes.set(id, [...(treeNodes.get(id) ?? []), node.Id])
  const keys = new Set([...types.map((t) => t.QuestTypeName), ...Object.values(regionKeys)])
  for (const c of chapters)
    for (const k of [c.ChapterNum, c.SectionNum, c.ActName, c.ChapterName]) keys.add(k)
  const questIds = new Set<number>()
  for (const { QuestId, Data: q } of rows) {
    if (!Number.isSafeInteger(QuestId) || QuestId <= 0 || QuestId !== q.Id || questIds.has(q.Id))
      throw Error('Invalid or duplicate quest ID: ' + QuestId)
    questIds.add(q.Id)
    keys.add(q.TidName)
    keys.add(q.TidDesc)
    if (q.RewardId && !drops.has(q.RewardId)) throw Error('Unknown quest drop: ' + q.RewardId)
  }
  const { regionFor, rewardChests, entities, mapAreas } = await locateQuests(rows)
  for (const area of mapAreas) keys.add(area.Title)
  const hiddenRows = rows.filter(({ Data }) => Data.Type === 11)
  const hiddenSteps = new Map(hiddenRows.map(({ QuestId }) => [QuestId, [] as QuestNode['Data'][]]))
  for (const { Key, Data } of nodes) hiddenSteps.get(parseInt(Key, 10))?.push(Data)
  const couriers = courierLabels(hiddenRows, hiddenSteps, entities)
  for (const labels of couriers.values()) for (const key of labels) keys.add(key)
  const text = await readTexts(languages, keys)
  const permanentActivities = new Set(
    activities.filter((a) => a.OpenType > 0 && a.PermanentSort >= 0).map((a) => a.Id),
  )
  const firstWins = new Set(
    challenges
      .filter(
        (c) =>
          permanentActivities.has(c.ActivityId) &&
          drops.get(c.FirstPassDropId)?.some((p) => p.Value > 0),
      )
      .map((c) => c.Id),
  )
  const achievementById = new Map(achievements.map((a) => [a.id, a]))
  const hiddenIds = new Set<number>()
  const categories = types.map((t) => ({
    id: t.Id,
    mainId: t.MainId,
    inQuestPanel: t.IsShowInQuestPanel,
    titleKey: t.QuestTypeName,
    texts: text(t.QuestTypeName),
  }))
  const quests = rows
    .map(({ Data: q }) => {
      const texts = text(q.TidName, q.TidDesc)
      const children = hiddenSteps.get(q.Id)
      let rewardNode: QuestNode['Data'] | undefined
      let courier: Record<string, { npc: string; area: string; action?: string }> | undefined
      if (children) {
        const achievementIds = [...(links.get(q.Id) ?? []), ...(steps.get(q.Id) ?? [])]
        const description =
          achievementIds.length === 1 ? achievementById.get(achievementIds[0])?.texts : undefined
        const match = hiddenQuest(q, children, {
          drops,
          firstWins,
          rewardChests,
          overlap: achievementQuests.has(q.Id) || associated.has(q.Id),
          description: description?.['zh-Hans'].description,
        })
        if (match) {
          hiddenIds.add(q.Id)
          rewardNode = match.node
          const labels = couriers.get(q.Id)?.map((key) => text(key))
          for (const [language, entry] of Object.entries(texts)) {
            const parts = labels?.map((label) => label[language].title)
            entry.title ??= hiddenTitle(description, language, parts)
            if (parts && entry.title) {
              const [, npc, area, action] = parts
              if (!npc || !area) throw Error('Incomplete courier labels: ' + q.Id + ' ' + language)
              courier ??= {}
              courier[language] = { npc, area, action: action?.replace(/[.。]$/, '') }
            }
          }
        }
      }
      const dropId = rewardNode?.RewardId ?? q.RewardId ?? null
      const rewards = (drops.get(dropId ?? 0) ?? []).map((p) => ({
        itemId: p.Key,
        quantity: p.Value,
      }))
      const conditions = q.ProvideType.Conditions ?? []
      if (!categories.some((t) => t.id === q.Type)) throw Error('Unknown quest type: ' + q.Type)
      for (const c of conditions) {
        const pre = c.PreQuest ?? c.PreChildQuest?.QuestId
        if (pre !== undefined && !questIds.has(pre)) throw Error('Unknown prerequisite: ' + pre)
      }
      return {
        id: q.Id,
        version: versionFor(q.Id),
        typeId: q.Type,
        courier,
        subType: q.SubType ?? null,
        regionId: q.RegionId,
        dungeonId: q.DungeonId ?? null,
        chapterId: q.ChapterId ?? null,
        treeNodeIds: treeNodes.get(q.Id) ?? [],
        tagId: q.TagId ?? null,
        key: q.Key,
        titleKey: q.TidName,
        descriptionKey: q.TidDesc,
        hidden: q.Type === 11 || !!q.IsHideInTaskList,
        hideInTaskList: q.IsHideInTaskList ?? false,
        distributeType: q.DistributeType,
        activityId: q.ActivityId ?? null,
        provideType: q.ProvideType.Type ?? null,
        conditions,
        dropId,
        rewardNodeId: rewardNode?.Id,
        // Empty previews do not establish a zero reward.
        astrite: rewards.length ? (rewards.find((r) => r.itemId === 3)?.quantity ?? 0) : null,
        rewards,
        completionAchievementIds: links.get(q.Id) ?? [],
        stepAchievementIds: steps.get(q.Id) ?? [],
        branchAchievementIds: branches.get(q.Id),
        texts,
      }
    })
    .sort((a, b) => a.id - b.id)
  const byId = new Map(quests.map((q) => [q.id, q]))

  const permanent = permanentGroups(quests, activities, hiddenIds)
  const areaOrder = new Map(mapAreas.map((a) => [text(a.Title)['zh-Hans'].title, a.SortIndex]))
  const { relations, displayOrder } = collectQuestOrder(permanent, byId, couriers, areaOrder)
  // Description-only matches are hints for a group, never evidence that a stage is complete.
  const permanentGroupsWithLinks = permanent.map((g) => {
    const quest = byId.get(g.id)!
    const title = quest.texts['zh-Hans'].title
    const named = quest.typeId !== 11 && title ? descriptions.get(title) : undefined
    const relatedAchievementIds = [...new Set([...(associated.get(g.id) ?? []), ...(named ?? [])])]
    return {
      ...g,
      ...relations.get(g.id)!,
      ...regionFor(g),
      ...(relatedAchievementIds.length ? { relatedAchievementIds } : {}),
    }
  })
  const languageCoverage = languages.map((language) => {
    const titles = quests.filter((q) => q.texts[language].title).length
    const descriptions = quests.filter((q) => q.texts[language].description).length
    return { language, available: titles > 0, titles, descriptions }
  })
  return {
    schemaVersion: 6,
    gameDataVersion,
    source: 'https://github.com/Arikatsu/WutheringWaves_Data/tree/' + gameRevision,
    revision: gameRevision,
    count: quests.length,
    languages,
    languageCoverage,
    // Other quests with the same date ID inherit an inferred date, not a separate announcement.
    openDates: [
      {
        dateId: 9006,
        serverTime: '2027-01-14T10:00:00',
        confirmedQuestId: 178000005,
        source: 'https://www.taptap.cn/moment/884388036517824123',
      },
    ],
    regions: Object.entries(regionKeys).map(([id, titleKey]) => ({
      id: Number(id),
      titleKey,
      texts: text(titleKey),
    })),
    categories,
    chapters: chapters.map((c) => ({
      id: c.Id,
      chapterNumber: text(c.ChapterNum),
      sectionNumber: text(c.SectionNum),
      act: text(c.ActName),
      titleKey: c.ChapterName,
      texts: text(c.ChapterName),
    })),
    compoundAchievements: compound,
    displayOrder,
    storyOrder: mainStoryOrder(
      tree,
      permanent.filter((g) => byId.get(g.id)!.typeId === 1),
    ),
    quests,
    permanentGroups: permanentGroupsWithLinks,
  }
}

if (import.meta.main) {
  const catalog = await collectQuests()
  await writeFile(
    filepath,
    await format(JSON.stringify(catalog), { ...(await resolveConfig(filepath)), filepath }),
  )
  console.log(
    'Collected',
    catalog.count,
    'quest records and',
    catalog.permanentGroups.length,
    'permanent groups.',
  )
}
