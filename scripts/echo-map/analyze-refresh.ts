import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { selectMapDataset } from '#src/features/echo-map/domain/map-data.ts'
import { writeJson } from './lib/files.ts'
import { behaviourNodes, FlatTable, openEditorData } from './lib/game/echo-level-pak.ts'
import { extractSpawns } from './lib/game/extract-echo-spawns.ts'
import { actionEntities, spawnPlayId } from './lib/game/spawn-refresh.ts'
import { groupEchoSpawns } from './lib/game/group-echo-spawns.ts'
import { floorRules } from './lib/game/map-mark-rules.ts'
import { extractMapMarks } from './lib/game/extract-map-marks.ts'
import { readMapDataset } from './lib/map-data.ts'

// Read-only study of the current client. Never replace the published point dataset here.
const client =
  process.env.WUWA_CLIENT ?? 'C:/Program Files/Wuthering Waves/Wuthering Waves Game/Client'
const out = join('artifacts', 'echo-spawns', 'refresh')
const source = await readMapDataset()
const map = selectMapDataset(source)
const definitions = new Map(map.echoes.map((e) => [e.id, e]))
const states = new Map(source.states.map((s) => [s.id, s]))

const marks = await extractMapMarks(client, source.states)
const floors = floorRules(marks.floors)
const { candidates, settlements, exclusions, plays, followups, questSteps } = extractSpawns(
  client,
  new Set(states.keys()),
  source.echoes,
  marks.preview,
)
const editor = openEditorData(client)
const play = (id: number) => new FlatTable(editor.get('LevelPlays/' + id + '.bytes'))

// Compare task and action types without treating a similar daily play as a
// replacement. Only a PreLevelPlay reference establishes that relationship.
function playShape(id: number) {
  const config = play(id)
  const nodes = behaviourNodes(config.table(42)!.table(1)!.table(7)!)
  const steps = nodes.map((node) => {
    const type = node.byte(0)
    const actions = (field: number) => node.tables(field).map((a) => a.byte(0))
    if (type === 11) return [type, node.byte(18), node.table(19)?.byte(0), actions(15), actions(16)]
    if (type === 1 || type === 12) return [type, actions(6)]
    return [type]
  })
  return JSON.stringify([config.int(10), config.byte(6), steps])
}

function describeTrigger(state: number, id: number) {
  const entity = new FlatTable(editor.get('Levels/' + state + '/' + id + '.bytes'))
  const refresh = entity
    .table(6)
    ?.tables(0)
    .find((c) => c.string(0) === 'RefreshComponent')
    ?.table(2)
  return { id, name: entity.string(4), refreshDisabled: refresh?.byte(0) === 1 }
}

function nodeActions(node: FlatTable) {
  const type = node.byte(0)
  if (type === 11) return [...node.tables(15), ...node.tables(16)]
  return type === 1 || type === 12 ? node.tables(6) : []
}

// Only attribute an action to a marker when the quest actually owns the entity.
// A removal in a branch is not proof that the entity stays gone after completion.
function questEvidence(stateId: number, entityId: number) {
  const path = 'EntityOwners/' + stateId + '/' + entityId + '.bytes'
  const owners = editor.has(path) ? new FlatTable(editor.get(path)).tables(3) : []
  const quests: string[] = []
  const removed: string[] = []
  for (const owner of owners) {
    if (owner.byte(0) !== 0) continue
    const id = owner.int(1)
    const quest = new FlatTable(editor.get('Quests/' + id + '.bytes'))
    quests.push(id + ' / ' + quest.string(10))
    const root = quest.table(42)?.table(1)?.table(7)
    if (!root) continue
    for (const node of behaviourNodes(root)) {
      const removesEntity = nodeActions(node).some(
        (action) => action.byte(0) === 25 && actionEntities(action).includes(entityId),
      )
      if (removesEntity) removed.push(id + '/' + node.int(1))
    }
  }
  return [quests.join('、'), removed.join('、')]
}

// Behaviour references are evidence for review, not a respawn policy. Even
// daily encounters can have both a kill objective and a treasure interaction.
function encounterEvidence(id: number) {
  const config = play(id)
  const nodes = behaviourNodes(config.table(42)!.table(1)!.table(7)!)
  const targets = new Set<number>()
  const spawned = new Set<number>()
  const removed = new Set<number>()
  const chests = new Set<number>()
  const triggers = new Map<number, ReturnType<typeof describeTrigger>[]>()
  const replacements = new Map<number, number[]>()
  const prerequisite = config
    .table(35)
    ?.tables(2)
    .find((c) => c.byte(0) === 1 || c.byte(0) === 2)
  const questId = prerequisite?.byte(0) === 1 ? prerequisite.int(1) : prerequisite?.table(1)?.int(0)
  const quest = questId && new FlatTable(editor.get('Quests/' + questId + '.bytes'))
  for (const node of nodes) {
    const type = node.byte(0)
    const task = type === 11
    let references: number[] = []
    if (task && node.byte(18) === 38) {
      const objective = node.table(19)!
      if (objective.byte(0) === 2) {
        references = [...objective.ints(2), ...objective.ints(3)]
        for (const target of references) targets.add(target)
        // Some scenes remove a staged actor before creating the combat target.
        const staged: number[] = []
        for (const action of node.tables(15)) {
          if (action.byte(0) === 25) staged.push(...actionEntities(action))
          if (action.byte(0) === 5 && staged.length) {
            const enemies = actionEntities(action).filter((enemy) => references.includes(enemy))
            for (const actor of staged) replacements.set(actor, enemies)
          }
        }
      }
    }
    if (task && node.byte(18) === 5 && node.table(19)?.byte(0) === 35) {
      references = node
        .table(19)!
        .table(2)!
        .tables(2)
        .filter((c) => c.byte(0) === 49)
        .flatMap((c) => c.ints(1))
    }
    if (references.length) {
      for (const entity of node
        .tables(16)
        .filter((a) => a.byte(0) === 5)
        .flatMap(actionEntities))
        triggers.set(
          entity,
          references.map((ref) => describeTrigger(config.int(10), ref)),
        )
    }
    for (const action of nodeActions(node)) {
      const kind = action.byte(0)
      if (kind !== 5 && kind !== 25 && kind !== 99) continue
      for (const entityId of actionEntities(action)) {
        if (kind === 5) spawned.add(entityId)
        else if (kind === 25) removed.add(entityId)
        else {
          const path = 'Levels/' + config.int(10) + '/' + entityId + '.bytes'
          if (!editor.has(path)) continue
          const components = new FlatTable(editor.get(path)).table(6)?.tables(0)
          if (components?.some((c) => c.string(0) === 'TreasureBoxComponent')) chests.add(entityId)
        }
      }
    }
  }
  return {
    targets,
    spawned,
    removed,
    chests: [...chests],
    triggers,
    replacements,
    prerequisite: quest ? questId + ' / ' + quest.string(10) : '',
    firstReward: config.byte(31) === 1 ? config.table(32)?.int(2) : undefined,
  }
}

function analyzeWild() {
  const rows = candidates.map((c) => ({
    ...c,
    exclusion: exclusions.get(c),
    inverted: !!states.get(c.stateId)!.gravityTiles.length && c.inverted,
    levelId: floors(c.stateId, 0, c.areaId, []).levelId,
  }))

  const audit = rows
    .filter((r) => definitions.has(r.echoId))
    .map((row) => {
      const playId = spawnPlayId(row.group)
      const owner = playId === undefined ? undefined : plays.get(playId)
      const questStep = playId === undefined ? undefined : questSteps.get(playId)?.get(row.entityId)
      const reason = row.exclusion
      return {
        row,
        name: definitions.get(row.echoId)!.name,
        playId,
        ownerType: owner?.type,
        questStep,
        noRefresh: owner?.noRefresh,
        reason,
      }
    })
  const publishedPoints = new Map(
    map.echoLocations.flatMap((p) =>
      p.entityIds.map((id) => [p.stateId + '/' + id, p.id] as const),
    ),
  )
  function roster(rows: typeof audit) {
    const counts = new Map<string, number>()
    for (const { row } of rows) counts.set(row.echoId, (counts.get(row.echoId) ?? 0) + 1)
    return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }
  const pointIds = (rows: typeof audit) => [
    ...new Set(rows.map(({ row }) => publishedPoints.get(row.stateId + '/' + row.entityId)!)),
  ]
  const pairs = Array.from(followups, ([first, daily]) => {
    const initialRows = audit.filter((r) => r.playId === first && r.reason === 'initialEncounter')
    const repeatedRows = audit.filter((r) => r.playId === daily)
    const center = (rs: typeof audit, k: 'x' | 'y' | 'z') =>
      rs.reduce((sum, r) => sum + r.row[k], 0) / rs.length
    const distance = Math.hypot(
      ...(['x', 'y', 'z'] as const).map((k) => center(initialRows, k) - center(repeatedRows, k)),
    )
    return {
      stateId: play(first).int(10),
      first,
      daily,
      firstName: play(first).string(5),
      dailyName: play(daily).string(5),
      firstCount: initialRows.length,
      dailyCount: repeatedRows.length,
      firstRoster: roster(initialRows),
      dailyRoster: roster(repeatedRows),
      dailyPoints: pointIds(repeatedRows),
      distance: Math.round(distance * 10) / 10,
      firstEntities: initialRows.map((r) => r.row.entityId),
      dailyEntities: repeatedRows.map((r) => r.row.entityId),
    }
  })
  function trial(excluded: typeof audit) {
    const removed = new Set(excluded.map((c) => c.row))
    const { groups } = groupEchoSpawns(rows.filter((r) => !removed.has(r)))
    const wild = groups.filter((g) => g.rows.some((r) => definitions.has(r.echoId)))
    const types = new Set(
      wild.flatMap((g) => g.rows.map((r) => r.echoId).filter((id) => definitions.has(id))),
    )
    return { excluded: removed.size, wildPoints: wild.length, wildSpecies: types.size }
  }
  const flagged = audit.filter((r) => r.reason)
  const nonRefreshing = flagged.filter((r) => r.reason === 'noPlayRefresh')
  const dailyExamples = new Map<string, number>()
  const types = new Set(nonRefreshing.map((r) => r.ownerType))
  for (const [id, config] of plays)
    if (config.daily && types.has(config.type)) dailyExamples.set(playShape(id), id)
  const evidence = new Map(
    [...new Set(nonRefreshing.map((r) => r.playId!))].map((id) => [
      id,
      {
        ...encounterEvidence(id),
        dailyExample: dailyExamples.get(playShape(id)),
      },
    ]),
  )
  const review = nonRefreshing.map(({ row, name, playId }) => {
    const {
      targets,
      spawned,
      removed,
      chests,
      triggers,
      prerequisite,
      firstReward,
      dailyExample,
      replacements,
    } = evidence.get(playId!)!
    const { stateId, entityId } = row
    return {
      stateId,
      entityId,
      name,
      playId: playId!,
      playName: play(playId!).string(5),
      target: targets.has(entityId),
      spawned: spawned.has(entityId),
      removed: removed.has(entityId),
      triggers: triggers.get(entityId) ?? [],
      prerequisite,
      firstReward,
      dailyExample,
      replacements: (replacements.get(entityId) ?? []).filter((id) =>
        nonRefreshing.some(
          (r) =>
            r.playId === playId &&
            r.row.entityId === id &&
            id !== entityId &&
            r.row.echoId === row.echoId,
        ),
      ),
      chests,
    }
  })

  const published = trial(flagged)
  assert.equal(published.wildPoints, map.echoLocations.filter((p) => !p.markId).length)
  for (const r of audit)
    assert.equal(publishedPoints.has(r.row.stateId + '/' + r.row.entityId), !r.reason, r.row.group)
  return {
    entities: audit.length,
    baseline: trial([]),
    published,
    initialEntities: pairs.reduce((sum, p) => sum + p.firstCount, 0),
    dailyEntities: pairs.reduce((sum, p) => sum + p.dailyCount, 0),
    noRefresh: nonRefreshing.length,
    noRefreshPlays: evidence.size,
    noRefreshTargets: review.filter((r) => r.target).length,
    noRefreshTargetsWithChest: review.filter((r) => r.target && r.chests.length).length,
    noRefreshScriptedRemoval: review.filter((r) => !r.target && r.spawned && r.removed).length,
    noRefreshWithDailyExample: review.filter((r) => r.dailyExample).length,
    noRefreshWithPrerequisite: review.filter((r) => r.prerequisite).length,
    noRefreshWithDisabledTriggers: review.filter(
      (r) => r.triggers.length && r.triggers.every((t) => t.refreshDisabled),
    ).length,
    noRefreshReplacements: review.filter((r) => r.replacements.length).length,
    questStepEntities: flagged.filter((r) => r.reason === 'questStep').length,
    retainedWithOwnRefresh: audit.filter((r) => r.noRefresh && !r.row.refreshDisabled).length,
    flagged,
    pairs,
    review,
  }
}
async function csv(file: string, rows: (string | number)[][]) {
  const text = rows
    .map((row) => row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(','))
    .join('\r\n')
  await writeFile(join(out, file), '\uFEFF' + text + '\r\n')
}

try {
  const { flagged, pairs, review, ...wild } = analyzeWild()
  await mkdir(out, { recursive: true })
  await csv('quest-steps.csv', [
    ['地图 ID', '已排除实体 ID', '声骸', '玩法 ID', '玩法名称', '任务和步骤'],
    ...flagged
      .filter((r) => r.reason === 'questStep')
      .map(({ row, name, playId, questStep }) => [
        row.stateId,
        row.entityId,
        name,
        playId!,
        play(playId!).string(5),
        questStep!,
      ]),
  ])
  await csv('excluded-plays.csv', [
    [
      '地图 ID',
      '实体 ID',
      '声骸',
      '玩法 ID',
      '玩法名称',
      '击杀目标',
      '生成动作引用',
      '移除动作引用',
      '同玩法宝箱 ID',
      '前置任务',
      '玩法首通奖励 ID',
      '生成前置实体',
      '其中关闭自身刷新的实体 ID',
      '同地图同类步骤的每日玩法示例（非关联复刷）',
      '同一步骤移除后生成的同种战斗目标 ID',
    ],
    ...review.map((r) => [
      r.stateId,
      r.entityId,
      r.name,
      r.playId,
      r.playName,
      r.target ? '是' : '否',
      r.spawned ? '是' : '否',
      r.removed ? '是' : '否',
      r.chests.join('、'),
      r.prerequisite,
      r.firstReward ?? '',
      r.triggers.map((t) => t.id + ' / ' + t.name).join('、'),
      r.triggers
        .filter((t) => t.refreshDisabled)
        .map((t) => t.id)
        .join('、'),
      r.dailyExample ?? '',
      r.replacements.join('、'),
    ]),
  ])
  const describe = (counts: Record<string, number>) =>
    Object.entries(counts)
      .map(([id, n]) => definitions.get(id)!.name + ' ×' + n)
      .join('、')
  await csv('daily-followups.csv', [
    [
      '地图 ID',
      '前置玩法 ID',
      '前置玩法',
      '怪物数',
      '每日玩法 ID',
      '每日玩法',
      '复刷怪物数',
      '中心距离（米）',
      '前置怪物配置',
      '复刷怪物配置',
      '已排除首通实体 ID',
      '保留复刷实体 ID',
      '复刷点位',
    ],
    ...pairs.map((p) => [
      p.stateId,
      p.first,
      p.firstName,
      p.firstCount,
      p.daily,
      p.dailyName,
      p.dailyCount,
      p.distance,
      describe(p.firstRoster),
      describe(p.dailyRoster),
      p.firstEntities.join('、'),
      p.dailyEntities.join('、'),
      p.dailyPoints.join('、'),
    ]),
  ])
  await writeJson(join(out, 'audit.json'), {
    packages: editor.packages,
    wild,
    settlements,
    flagged,
    pairs,
    review,
  })
  for (const [kind, file] of [
    ['NightmareSpawnPoint', 'nightmare.csv'],
    ['MonsterSettlement', 'settlement.csv'],
  ]) {
    await csv(file, [
      ['聚落', '标记 ID', '玩法 ID', '每日怪物上限', '声骸 ID', '声骸', 'COST', '配置数量'],
      ...settlements
        .filter((p) => p.kind === kind)
        .flatMap((p) =>
          p.members.map((m) => [
            p.name,
            p.markId,
            p.playId,
            p.limit,
            m.echoId,
            m.name,
            m.cost,
            m.count,
          ]),
        ),
    ])
  }
  await csv('excluded-spawns.csv', [
    [
      '排除原因',
      '地图 ID',
      '实体 ID',
      '声骸',
      '归属',
      'X',
      'Y',
      'Z',
      '关联的每日玩法 ID',
      '玩法名称',
    ],
    ...flagged.map(({ row: r, name, reason, playId }) => [
      reason!,
      r.stateId,
      r.entityId,
      name,
      r.group,
      r.x,
      r.y,
      r.z,
      playId ? (followups.get(playId) ?? '') : '',
      playId ? play(playId).string(5) : '',
    ]),
  ])
  const navigationIds = new Set(map.navigationPoints.map((m) => m.id))
  for (const mark of marks.candidates)
    assert.equal(
      navigationIds.has('mark-' + mark.markId),
      !!(mark.textId && !mark.exclusion),
      String(mark.markId),
    )
  await csv('navigation.csv', [
    [
      '地图 ID',
      '定位点 ID',
      '名称',
      '显示判定',
      '显示条件',
      '完成后显示标记',
      '完成后文案 ID',
      '活动 ID',
      '活动关联来源',
      '匹配副本入口',
      '标记实体 ID',
      '标记归属任务',
      '移除标记实体的任务和节点',
      '传送实体 ID',
      '落点归属任务',
      '移除传送实体的任务和节点',
    ],
    ...marks.candidates.map((m) => [
      m.stateId,
      m.markId,
      m.name,
      m.exclusion ?? (m.textId ? 'permanent' : 'missingTextId'),
      m.showCondition,
      m.finishShow,
      m.finishTextId ?? '',
      m.activities.map((a) => a.id).join('、'),
      m.activities.map((a) => a.source).join('、'),
      m.dungeonEntrance ? m.relativeId : '',
      m.entityId,
      ...questEvidence(m.stateId, m.entityId),
      m.transfer?.entityId ?? '',
      ...(m.transfer ? questEvidence(m.transfer.stateId, m.transfer.entityId) : ['', '']),
    ]),
  ])
  console.log(wild)
  console.table(
    settlements.map(({ markId, kind, c1, c3, limit }) => ({ markId, kind, c1, c3, limit })),
  )
} finally {
  editor.close()
}
