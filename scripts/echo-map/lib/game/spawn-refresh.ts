import { behaviourNodes, FlatTable, type openEditorData } from './echo-level-pak.ts'

export function spawnPlayId(group: string) {
  return group.startsWith('LevelPlay/') ? Number(group.split('/')[2]) : undefined
}

export function actionEntities(action: FlatTable) {
  return action
    .table(2)!
    .table(2)!
    .ints(action.byte(0) === 5 ? 3 : 0)
}

// CompareQuestState: 3 is completed, 0/1 are Eq/Ne. A time window
// constrains when the spawn is available, but repeats each game day.
export function completedWorldCondition(kind: number, state: number, comparison: number) {
  if (kind === 1) return comparison === 0 ? state === 3 : comparison === 1 && state !== 3
  if (kind === 23) return state === 2 && comparison === 0
  return kind === 3 || kind === 10 // data bank level, hour range
}

export function dailySchedule(type: number, day: number, seconds: number) {
  return (type === 2 && day === 1) || (type === 1 && seconds === 86400)
}

function dailyRule(type: number, rule?: FlatTable) {
  if (!rule || !dailySchedule(type, rule.byte(0), rule.int(1))) return false
  return (rule.table(5)?.tables(2) ?? []).every((c) =>
    c.byte(0) === 23
      ? completedWorldCondition(23, c.byte(3), c.byte(2))
      : completedWorldCondition(c.byte(0), c.byte(2), c.byte(3)),
  )
}

function dailySelf(refresh?: FlatTable) {
  return (
    refresh && !refresh.byte(0) && !refresh.byte(3) && dailyRule(refresh.byte(1), refresh.table(2))
  )
}

function component(entity: FlatTable, name: string) {
  return entity
    .table(6)
    ?.tables(0)
    .find((c) => c.string(0) === name)
    ?.table(2)
}

// Some monsters are created by another entity (a wave spawner, interactable
// or breakable). Check its actual child list before inheriting its schedule.
function createsChild(entity: FlatTable, child: number) {
  const waves = component(entity, 'SpawnMonsterComponent')
  if (waves && !waves.byte(0) && waves.tables(3).some((w) => w.ints(2).includes(child))) return true
  const interact = component(entity, 'InteractComponent')
  const life = component(entity, 'SceneItemLifeCycleComponent')
  const actions = [
    ...(interact?.tables(11).flatMap((t) => t.table(2)?.tables(1) ?? []) ?? []),
    ...(life?.table(2)?.tables(2) ?? []),
  ]
  return actions.some((a) => a.byte(0) === 5 && actionEntities(a).includes(child))
}

export function spawnOwnership(
  editor: ReturnType<typeof openEditorData>,
  map: number,
  id: number,
  refresh?: FlatTable,
) {
  const direct = 'Entity/' + map + '/' + id
  const self = dailySelf(refresh) ? 'self' : undefined
  // Follow an intermediate spawner to its controlling play or refresh group.
  function resolve(child: number, nested: boolean): { group: string; daily?: string } {
    const path = 'EntityOwners/' + map + '/' + child + '.bytes'
    const owners = editor.has(path) ? new FlatTable(editor.get(path)).tables(3) : []
    if (!owners.length) return { group: direct, daily: nested ? undefined : self }
    if (owners.length !== 1) return { group: direct }
    const owner = owners[0],
      type = owner.byte(0),
      a = owner.int(1),
      b = owner.int(2)
    if (type === 1 && editor.has('LevelPlays/' + a + '.bytes')) {
      if (!nested) return { group: 'LevelPlay/' + map + '/' + a, daily: self }
      const play = readSpawnPlay(new FlatTable(editor.get('LevelPlays/' + a + '.bytes')))
      return {
        group: direct,
        daily: play.stateId === map && play.daily ? 'spawnerPlay' : undefined,
      }
    }
    const parentPath = 'Levels/' + map + '/' + b + '.bytes'
    if (type !== 2 || a !== map || !editor.has(parentPath)) return { group: direct }
    const parent = new FlatTable(editor.get(parentPath))
    const group = component(parent, 'RefreshGroupComponent')
    if (group) {
      const listed = group.table(3)?.ints(1).includes(child)
      const daily = listed && !group.byte(0) && dailyRule(group.byte(4), group.table(5))
      return {
        group: nested ? direct : 'RefreshGroup/' + map + '/' + b,
        daily: daily ? (nested ? 'spawnerGroup' : 'group') : undefined,
      }
    }
    if (nested || !createsChild(parent, child)) return { group: direct }
    if (dailySelf(component(parent, 'RefreshComponent'))) return { group: direct, daily: 'trigger' }
    return resolve(b, true)
  }
  return resolve(id, false)
}

// Match a confirmed quest step and the same entity on both edges of that
// step. Independent actions elsewhere in the play do not imply a quest spawn.
export function questStepSpawns(config: FlatTable, editor: ReturnType<typeof openEditorData>) {
  const result = new Map<number, string>()
  for (const node of behaviourNodes(config.table(42)!.table(1)!.table(7)!)) {
    if (node.byte(0) !== 11 || node.byte(18) !== 5 || node.table(19)?.byte(0) !== 35) continue
    const conditions = node.table(19)!.table(2)!.tables(2)
    if (conditions.length !== 1 || conditions[0].byte(0) !== 31) continue
    const enter = node
      .tables(15)
      .filter((a) => a.byte(0) === 5)
      .flatMap(actionEntities)
    const exit = node
      .tables(16)
      .filter((a) => a.byte(0) === 25)
      .flatMap(actionEntities)
    const temporary = enter.filter((id) => exit.includes(id))
    if (!temporary.length) continue
    const questId = conditions[0].int(1)
    const stepId = conditions[0].int(2)
    const quest = new FlatTable(editor.get('Quests/' + questId + '.bytes'))
    const step = behaviourNodes(quest.table(42)!.table(1)!.table(7)!).find(
      (n) => n.int(1) === stepId,
    )
    if (!step) continue
    const label = [questId, quest.string(10), stepId, step.string(2)].join(' / ')
    for (const entity of temporary) result.set(entity, label)
  }
  return result
}

// LevelPlayRefreshConfig, LevelPlayOpenCondition and LevelPlay.Type in the editor tables.
export function readSpawnPlay(config: FlatTable) {
  const conditions = config.table(35)?.tables(2) ?? []
  const refresh = config.byte(33)
  return {
    stateId: config.int(10),
    type: config.byte(6),
    noRefresh: refresh === 7,
    // Prerequisites for exploration, a quest, a quest step or another play
    // have been satisfied in the completed world. Event activation is separate.
    daily:
      refresh === 6 &&
      config.table(34)?.byte(1) === 1 &&
      config.table(36)?.byte(0) !== 2 &&
      conditions.every((c) => [0, 1, 2, 4].includes(c.byte(0))),
    // A single PreLevelPlay condition explicitly links the daily encounter to its prerequisite.
    prerequisite:
      conditions.length === 1 && conditions[0].byte(0) === 4 ? conditions[0].int(1) : undefined,
  }
}

export function findDailyFollowups(plays: ReadonlyMap<number, ReturnType<typeof readSpawnPlay>>) {
  const monsterTreasure = 3
  const followups = new Map<number, number>()
  for (const [id, daily] of plays) {
    const first = daily.prerequisite
    if (!daily.daily || daily.type !== monsterTreasure || first === undefined) continue
    const initial = plays.get(first)
    if (initial?.noRefresh && initial.type === monsterTreasure && initial.stateId === daily.stateId)
      followups.set(first, id)
  }
  return followups
}
