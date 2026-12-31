// Review the extracted quests and challenge rewards. Run after quest:sync.
// mise exec -- node scripts/quests/audit-hidden.mjs
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readGameTable } from '../echo-map/lib/local-resources.ts'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const raw = read('data/quest-catalog.json')
const cache = join('artifacts/map-text', raw.revision)
const table = (key) => read(join(cache, 'bin-' + key + '.json'))
const out = 'artifacts/quest-hidden-review'
const index = (rows, key = 'Id') => new Map(rows.map((x) => [x[key], x]))
const uniq = (a) => [...new Set(a.filter(Boolean))]
const records = raw.quests.filter((q) => q.typeId === 11)
const source = index(
  table('questdata')
    .map((x) => x.Data)
    .filter((x) => x.Type === 11),
)
assert.deepEqual(new Set(source.keys()), new Set(records.map((q) => q.id)))
const nodes = new Map()
for (const { Key, Data } of table('questnodedata')) {
  const id = parseInt(Key, 10)
  if (!source.has(id)) continue
  if (!nodes.has(id)) nodes.set(id, [])
  nodes.get(id).push(Data)
}
const texts = new Map(
  ['', '_1sthalf', '_2ndhalf']
    .flatMap((s) => read(join(cache, 'zh-Hans-multi_text' + s + '.json')))
    .map((t) => [t.Id, t.Content]),
)
const catalog = read('data/item-catalog.json').items
const itemName = (id) => catalog[id]?.names['zh-Hans'] || '物品 ' + id
const drops = index(table('droppackage'))
const preview = (id) => (drops.get(id)?.DropPreview ?? []).filter((p) => p.Value > 0)
const reward = (id) =>
  preview(id)
    .map((p) => itemName(p.Key) + '×' + p.Value)
    .join('、')
const stars = (id) => preview(id).find((p) => p.Key === 3)?.Value || 0
const challenges = index(
  await readGameTable(
    'bin-phantombattlechallenge',
    'BinData/PhantomBattle/phantombattlechallenge.json',
  ),
)
const activities = index(table('activity'))
const areas = index(table('area'), 'AreaId')
const groups = new Set(raw.permanentGroups.flatMap((g) => [...g.requiredIds, ...g.alternativeIds]))
const nextByItem = new Map()
const nextByStep = new Map()
function add(map, key, value) {
  if (!map.has(key)) map.set(key, new Set())
  map.get(key).add(value)
}
for (const q of raw.quests) {
  if (!groups.has(q.id)) continue
  for (const c of q.conditions) {
    if (c.Type === 'Item') for (const x of c.Items) add(nextByItem, x.ItemId, q.id)
    if (c.PreChildQuest)
      add(nextByStep, c.PreChildQuest.QuestId + '_' + c.PreChildQuest.ChildQuestId, q.id)
  }
}
const quests = index(raw.quests, 'id')
const achievements = index(read('data/achievement-catalog.json').achievements, 'id')
const conditionGroups = index(table('conditiongroup')),
  conditions = index(table('condition'))
const byVar = new Map(),
  byPlay = new Map(),
  byChallenge = new Map(),
  byQuest = new Map(),
  alternateQuest = new Map(),
  alternateVar = new Map()
for (const id of achievements.keys()) {
  // A second set of groups exists for some achievements. Keep it as a review
  // hint only, without changing the links in the published catalog.
  for (const key of conditionGroups.get((101000000 + id) * 10)?.GroupId ?? []) {
    for (const { Key, Value } of conditions.get(key).LimitParams) {
      if (Key === 'NewQuestId') add(alternateQuest, Number(Value), id)
      if (Key === 'VDName') add(alternateVar, Value, id)
    }
  }
  for (const key of conditionGroups.get(101000000 + id)?.GroupId ?? []) {
    const c = conditions.get(key)
    for (const { Key, Value } of c.LimitParams) {
      if (Key === 'NewQuestId') add(byQuest, Number(Value), id)
      if (Key === 'LevelPlayId') add(byPlay, Number(Value), id)
      if (Key === 'ChallengeId') {
        const event = c.LimitParams.find((p) => p.Key === 'ActivityId')
        if (event) add(byChallenge, event.Value + '_' + Value, id)
      }
      if (c.Type === 'VarDefineInt' && Key === 'VDName') add(byVar, Value, id)
    }
  }
}
const refs = new Set(
  [...source.values()].flatMap((q) => [
    ...(q.Reference ?? []),
    ...(q.Children ?? []),
    ...(q.WeakReference ?? []),
  ]),
)
const entities = new Map()
for (const shard of [1, 2]) {
  for (const e of table('levelentityconfig_' + shard)) {
    const key = 'e_' + e.MapId + '_' + e.EntityId
    if (!refs.has(key)) continue
    const title = texts.get(e.ComponentsData.BaseInfoComponent?.TidName)
    const area = texts.get(areas.get(e.AreaId)?.Title)
    const drop = e.ComponentsData.RewardComponent?.RewardId
    entities.set(key, {
      title,
      area,
      drop,
      treasure: /Treasure/i.test(e.BlueprintType),
    })
  }
}
const plays = new Map()
for (const { Data: x } of table('levelplaydata')) {
  const k = 'l_' + x.LevelId + '_' + x.Id
  if (refs.has(k) && x.LevelPlayRewardConfig?.RewardId)
    plays.set(k, x.LevelPlayRewardConfig.RewardId)
}
function walk(obj, visit) {
  if (!obj || typeof obj !== 'object') return
  visit(obj)
  for (const x of Object.values(obj)) walk(x, visit)
}
// Make a distinction between actions and proximity checks. Reaching an NPC
// and talking once does not by itself prove a multi-step quest.
const actions = new Map(
  Object.entries({
    DoInteract: '互动',
    HandInItems: '交付',
    Kill: '战斗',
    UseSkill: '施放技能',
    UseItem: '使用道具',
    FinishBvbChallenge: '对战',
    CheckLevelPlay: '完成玩法',
    UseWeatherSwitch: '切换天气',
    FinishDungeon: '完成副本',
    EnterDungeon: '进入副本',
  }),
)
function stages(origin, steps) {
  const children = Object.groupBy(steps, (s) => s.ParentNodeId)
  const parallels = []
  const targets = []
  const labels = []
  const gates = new Set()
  const variables = []
  const accepting = origin.DistributeType === 'Interact' && !!origin.AddInteractOption
  if (accepting) labels.push('接取对话')
  for (const s of steps) {
    const track = s.TrackTarget?.TrackType
    if (track?.Locations?.length || track?.EntityIds?.length) targets.push(s.Id)
    const c = s.Condition
    if (!c) continue
    const options = uniq((c.AddOptions ?? []).map((o) => texts.get(o.Option.TidContent)))
    const label =
      actions.get(c.Type) ??
      { ReachArea: '到达', ReadPhoneMessage: '飞讯', ScheduleTime: '约定时间' }[c.Type]
    if (label) labels.push(s.Id + ' ' + (options.join('或') || label))
    walk(c, (x) => {
      if (x.Type === 'CompareQuestState' || x.Type === 'CheckChildQuestFinished') {
        if (x.QuestId !== origin.Id) gates.add(x.QuestId)
      }
      if (x.Var1?.Source === 'Global' && x.Var2?.Source === 'Constant')
        variables.push({ name: x.Var1.Keyword, op: x.Compare, value: x.Var2.Value })
    })
  }
  // Estimate an upper bound on distinct action nodes along one route.
  // Count=0 is left unspecified. Keep it visible for review.
  function visit(s) {
    if (s.Type === 'AlwaysFalse') return [0, 0]
    const branches = (children[s.Id] ?? []).map(visit)
    let take = branches.length
    if (s.Type === 'ConditionSelector') take = 1
    if (s.Type === 'ParallelSelect') {
      parallels.push({ node: s.Id, count: s.Count, size: branches.length })
      if (s.Count > 0) take = s.Count
    }
    const direct = actions.has(s.Condition?.Type)
    const auxiliary = ['ReachArea', 'ReadPhoneMessage'].includes(s.Condition?.Type)
    return [Number(direct), Number(direct || auxiliary)].map((base, i) =>
      branches
        .map((b) => b[i])
        .sort((a, b) => b - a)
        .slice(0, take)
        .reduce((a, b) => a + b, base),
    )
  }
  const [active, broad] = visit(children[0][0]).map((n) => n + Number(accepting))
  return { active, broad, labels, targets, parallels, gates: [...gates], variables }
}
function inspect(q) {
  const origin = source.get(q.id),
    steps = nodes.get(q.id) ?? [],
    tree = index(steps)
  const title = q.texts['zh-Hans'].title
  const goodName = title && !/^(test|dnt)/i.test(title)
  const flow = stages(origin, steps)
  const isEvent = q.distributeType === 'Activity'
  const timed = q.conditions.some((c) => c.Type === 'OpenDate' && c.OpenType === 'InTimeRange')
  const excluded = timed || isEvent || ['Daily', 'Passive'].includes(q.distributeType)
  const types = steps.flatMap((s) => (s.Condition?.Type ? [s.Condition.Type] : []))
  const tips = uniq(
    steps.map((s) => texts.get(s.TidTip)).filter((s) => s && !/^(test|dnt)/i.test(s)),
  )
  const links = new Set([
    ...q.completionAchievementIds,
    ...q.stepAchievementIds,
    ...(q.branchAchievementIds ?? []),
    ...(byQuest.get(q.id) ?? []),
  ])
  const alternate = new Set(alternateQuest.get(q.id))
  const hints = new Set(),
    playIds = new Set(),
    seenEntities = new Set(),
    boxes = new Set(),
    items = new Set(),
    mail = new Set(),
    follow = new Set(),
    duels = [],
    levelRewards = [],
    packets = [],
    titles = new Set()
  for (const ref of origin.Reference ?? [])
    if (plays.has(ref)) levelRewards.push(ref + ' #' + plays.get(ref))
  for (const step of [origin, ...steps]) {
    const child = step !== origin
    // Keep each payout path separate. A repeated preview is not an additional payout.
    let parent = tree.get(step.ParentNodeId)
    const branches = []
    while (parent) {
      if (parent.Type === 'ConditionSelector') branches.push('条件选择')
      if (parent.Type === 'ParallelSelect') {
        const p = flow.parallels.find((p) => p.node === parent.Id)
        if (p) branches.push('并行 ' + (p.count || '未指定') + '/' + p.size)
      }
      parent = tree.get(parent.ParentNodeId)
    }
    if (child) for (const id of nextByStep.get(q.id + '_' + step.Id) ?? []) follow.add(id)
    // Slots contain embedded copies of child nodes already in QuestNodeData.
    const { Slots, ...record } = step
    walk(record, (x) => {
      if (x.RewardId)
        packets.push({
          node: child ? step.Id : 0,
          drop: x.RewardId,
          stars: stars(x.RewardId),
          preview: reward(x.RewardId),
          branches,
          unlocks: [...(nextByStep.get(q.id + '_' + step.Id) ?? [])],
        })
      if (x.Name === 'GetItem')
        for (const item of x.Params.Items ?? []) {
          items.add(item.ItemId)
          for (const id of nextByItem.get(item.ItemId) ?? []) follow.add(id)
        }
      if (x.Name === 'SendNpcMail') mail.add(x.Params.MailId)
      if (x.Type === 'FinishBvbChallenge') {
        const b = challenges.get(x.BvbChallengeId)
        const event = activities.get(b?.ActivityId)
        if (b) for (const id of byChallenge.get(b.ActivityId + '_' + b.Id) ?? []) hints.add(id)
        if (b && preview(b.FirstPassDropId).length)
          duels.push({
            id: b.Id,
            title: texts.get(b.ChallengeName),
            reward: reward(b.FirstPassDropId),
            permanent: event?.OpenType > 0 && event?.PermanentSort >= 0,
          })
      }
      if (x.Name === 'SetEntityVisible' && x.Params.Visible)
        for (const id of x.Params.EntityIds ?? []) {
          const key = 'e_' + q.dungeonId + '_' + id,
            e = entities.get(key)
          if (e?.treasure && e.drop) boxes.add(key)
        }
      if (x.EntityId && x.Option) seenEntities.add('e_' + q.dungeonId + '_' + x.EntityId)
      if (x.FlowListName) titles.add(x.FlowListName)
      if (x.Type === 'CheckLevelPlay' || x.Type === 'CheckLevelPlayState')
        for (const pid of x.LevelPlayIds ?? [x.LevelId]) {
          playIds.add(pid)
          for (const aid of byPlay.get(pid) ?? []) hints.add(aid)
        }
      const v =
        x.Name === 'SetVar' ? x.Params.VarLeft : x.Name === 'CalculateVar' ? x.Params.Result : null
      if (v?.Source === 'Global') {
        for (const a of byVar.get(v.Keyword) ?? []) hints.add(a)
        for (const a of alternateVar.get(v.Keyword) ?? []) alternate.add(a)
      }
    })
  }
  const people = uniq(
    [...seenEntities].map((k) => {
      const e = entities.get(k)
      return e?.title ? [e.title, e.area].filter(Boolean).join(' · ') : null
    }),
  )
  const linked = [...links],
    indirect = [...hints].filter((id) => !links.has(id))
  const hasSteps = steps.some((s) => s.Type === 'QuestSucceed')
  const starPackets = packets.filter((p) => p.stars > 0)
  const achievementTitle = linked
    .map(
      (id) =>
        achievements.get(id)?.texts['zh-Hans'].description?.match(/完成.*任务「([^」]+)」/)?.[1],
    )
    .find(Boolean)
  const related = [
    ...flow.gates,
    ...q.conditions.map((c) => c.PreQuest ?? c.PreChildQuest?.QuestId),
  ]
    .map((id) => quests.get(id))
    .filter(Boolean)
  const events = related
    .filter((t) => t.distributeType === 'Activity' && !groups.has(t.id))
    .map((t) => t.id)
  const sameTitle =
    goodName && related.some((t) => groups.has(t.id) && t.texts['zh-Hans'].title === title)
  return {
    current: groups.has(q.id),
    excluded,
    flow,
    events,
    sameTitle: !!sameTitle,
    achievementTitle,
    goodName: !!goodName,
    alternate: [...alternate],
    // Keep distinct packets, including a main preview if it differs from the node.
    starDrops: uniq(starPackets.map((p) => p.drop)),
    id: q.id,
    version: q.version,
    title,
    key: q.key,
    mode: q.distributeType,
    activity: q.activityId,
    timed,
    hasSteps,
    types,
    tips,
    people,
    playIds: [...playIds],
    flows: [...titles],
    requires: q.conditions,
    follow: [...follow],
    packets,
    granted: [...items].map((id) => ({ id, name: itemName(id) })),
    mail: [...mail],
    boxes: [...boxes].map((k) => ({
      key: k,
      drop: entities.get(k).drop,
      preview: reward(entities.get(k).drop),
    })),
    duels,
    levelRewards,
    linked,
    indirect,
  }
}
const rows = records.map(inspect)
const starred = rows.filter((r) => r.starDrops.length)
function classify(r) {
  const { active, broad, variables, targets } = r.flow
  if (r.excluded) return '活动、限时、每日或被动'
  if (!r.hasSteps) return '缺少完成节点'
  if (r.starDrops.length) {
    if (r.alternatives.length) return '星声 · 互斥结算合并'
    if (r.follow.length)
      return r.packets.some((p) => p.stars && p.unlocks.length)
        ? '星声 · 按交付节点关联后续'
        : '星声 · 系列前置'
    if (r.starDrops.length > 1 || r.packets.filter((p) => p.stars && p.node).length > 1)
      return '星声 · 多路径待核'
    if (r.packets.some((p) => p.stars && p.branches.length)) return '星声 · 并行结算待核'
    if (active) return '星声 · 独立交互'
    if (r.playIds.length > 1 || (r.goodName && variables.some((v) => v.op === 'Ge' && v.value > 1)))
      return '星声 · 区域累计'
    return '星声 · 状态结算待核'
  }
  if (r.events.length) return '有活动节点依赖'
  if (r.sameTitle) return '已有同名任务的后续'
  if (r.achievementTitle && active >= 2 && r.packets.some((p) => p.preview))
    return '成就明确指向多步任务'
  if (r.linked.length || r.indirect.length || r.alternate.length) return '成就关联待辨'
  if (r.boxes.length) return active >= 2 && r.goodName ? '多步寻宝' : '宝箱显形'
  if (r.duels.some((d) => d.permanent)) {
    if (active < 2) return '单独玩法检查'
    return r.goodName && targets.length && r.tips.length ? '具名对战与目标指引' : '散点对战待核'
  }
  if (active >= 2) {
    if (r.goodName) return '具名多步互动'
    if (!r.types.includes('DoInteract') && r.mode !== 'Interact') return '多个玩法检查'
    if (r.types.some((t) => !['DoInteract', 'CheckLevelPlay'].includes(t) && actions.has(t)))
      return '多种操作待核'
    return '连续互动待核'
  }
  if (
    r.packets.some((p) => p.preview) &&
    r.requires.some((c) => c.Type === 'PreQuest' && (source.has(c.PreQuest) || targets.length)) &&
    (active || targets.length)
  )
    return '有奖励的后续待核'
  if (broad >= 2 && active) return '到达或飞讯加操作'
  if (r.goodName && targets.length) return '具名指引待核'
  if (
    r.packets.some((p) => p.preview) ||
    r.granted.length ||
    r.mail.length ||
    r.levelRewards.length
  )
    return '其他物品或玩法线索'
  return active ? '单次操作' : '其他流程与状态'
}
const standalone = new Set([
  '星声 · 独立交互',
  '星声 · 区域累计',
  '成就明确指向多步任务',
  '多步寻宝',
])
const relatedTags = new Set(['星声 · 系列前置', '星声 · 按交付节点关联后续', '星声 · 互斥结算合并'])
function suggestion(r) {
  if (r.standalone) return r.current ? '保留' : '建议补录'
  if (r.relation) return '关联处理'
  if (r.excluded) return '排除'
  if (r.starDrops.length) return '核验结算'
  if (r.sameTitle) return '挂原任务'
  if (r.events.length) return '核对活动依赖'
  if (r.tag === '成就关联待辨') return '优先成就页'
  if (r.multi || r.tag === '有奖励的后续待核') return '流程复核'
  return '不自动收录'
}
for (const r of rows) {
  // A shared drop alone is insufficient. Require conflicting equality checks
  // on the same global as evidence for reviewing alternative settlements.
  r.alternatives = starred
    .filter(
      (t) =>
        t.starDrops.some((d) => r.starDrops.includes(d)) &&
        r.id !== t.id &&
        r.flow.variables.some(
          (v) =>
            v.op === 'Eq' &&
            t.flow.variables.some((w) => w.name === v.name && w.op === 'Eq' && w.value !== v.value),
        ),
    )
    .map((t) => t.id)
  r.tag = classify(r)
  r.standalone = standalone.has(r.tag)
  r.relation = relatedTags.has(r.tag)
  r.multi = !r.excluded && r.flow.broad >= 2
  r.suggestion = suggestion(r)
  r.fixedStars = r.standalone && r.starDrops.length === 1 ? stars(r.starDrops[0]) : null
}
const candidates = rows.filter((r) => r.standalone)
const staged = rows.filter((r) => r.multi)
const focus = rows.filter((r) => r.multi || r.starDrops.length)
const summary = {
  starred: starred.length,
  mainStars: starred.filter((r) => r.packets.some((p) => !p.node && p.stars)).length,
  active: staged.filter((r) => r.flow.active >= 2).length,
  broad: staged.length,
  overlap: staged.filter((r) => r.starDrops.length).length,
  focus: focus.length,
  standalone: candidates.length,
  fixedStars: candidates.reduce((n, r) => n + (r.fixedStars ?? 0), 0),
  related: rows.filter((r) => r.relation).length,
}
assert.equal(summary.focus, summary.starred + summary.broad - summary.overlap)
const totals = Object.fromEntries(
  Object.entries(Object.groupBy(rows, (r) => r.tag)).map(([k, v]) => [k, v.length]),
)
assert.equal(rows.length, new Set(rows.map((r) => r.id)).size)
mkdirSync(out, { recursive: true })
writeFileSync(
  join(out, 'evidence.json'),
  JSON.stringify(
    { version: raw.gameDataVersion, revision: raw.revision, summary, totals, rows },
    null,
    2,
  ) + '\n',
)
const aName = (id) => id + ' ' + achievements.get(id)?.texts['zh-Hans'].title
const cells = [
  [
    '任务 ID',
    '建议',
    '脚本初筛',
    '独立星声预览',
    '星声包预览（按包去重，不相加）',
    '中文标题',
    '内部标注',
    '现已收录',
    '主动节点上限',
    '含到达或飞讯的上限',
    '操作节点（不代表先后）',
    '目标节点',
    '并行节点与要求数量',
    '关联活动任务',
    '额外成就条件线索',
    '疑似互斥结算',
    '版本',
    '派发',
    '步骤有完成节点',
    '条件',
    '目标提示',
    '关联玩法 ID',
    '对象与地区',
    '前置条件',
    '解锁常驻任务 ID',
    '主表或节点奖励预览（不累加）',
    '发放物品',
    '邮件',
    '挑战首胜',
    '显形宝箱',
    '共用玩法奖励包',
    '关联成就',
    '变量或玩法交叉线索',
    '剧情标注',
  ],
]
for (const r of rows)
  cells.push([
    r.id,
    r.suggestion,
    r.tag,
    r.fixedStars,
    r.starDrops.map((id) => '#' + id + ' ×' + stars(id)),
    r.title || r.achievementTitle,
    r.key,
    r.current ? '是' : '否',
    r.flow.active,
    r.flow.broad,
    r.flow.labels,
    r.flow.targets,
    r.flow.parallels.map((p) => p.node + ' 要求 ' + (p.count || '未指定') + '/' + p.size),
    r.events,
    r.alternate.map(aName),
    r.alternatives,
    r.version,
    r.mode,
    r.hasSteps ? '是' : '否',
    r.types,
    r.tips,
    r.playIds,
    r.people,
    r.requires.map((c) => JSON.stringify(c)),
    r.follow,
    r.packets.map(
      (p) =>
        (p.node ? '节点 ' + p.node : '主表') +
        (p.branches.length ? '（' + p.branches.join('、') + '）' : '') +
        ' #' +
        p.drop +
        ' ' +
        (p.preview || '未列预览') +
        (p.unlocks.length ? ' → ' + p.unlocks.join('、') : ''),
    ),
    r.granted.map((x) => x.name),
    r.mail,
    r.duels.map((x) => x.title + ' ' + x.reward),
    r.boxes.map((b) => b.key + ' ' + b.preview),
    r.levelRewards,
    r.linked.map(aName),
    r.indirect.map(aName),
    r.flows,
  ])
const quote = (v) =>
  '"' + String(Array.isArray(v) ? v.join(' / ') : (v ?? '')).replaceAll('"', '""') + '"'
function csv(name, filter) {
  const selected = cells.filter((_, i) => i === 0 || filter(rows[i - 1]))
  writeFileSync(
    join(out, name + '.csv'),
    '\uFEFF' + selected.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n',
  )
}
csv('all', () => true)
csv('focus', (r) => r.multi || r.starDrops.length)
csv('stars', (r) => r.starDrops.length)
csv('stages', (r) => r.multi)
csv('candidates', (r) => r.standalone)
console.log('Review summary:', summary)
console.log(
  'Reviewed hidden records:',
  rows.length,
  'Nodes:',
  [...nodes.values()].reduce((n, v) => n + v.length, 0),
)
