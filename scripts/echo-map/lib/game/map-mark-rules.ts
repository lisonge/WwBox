type Table = <T>(name: string, path: string) => Promise<T[]>
type Group = { Id: number; GroupId: number[]; Relation: number }
type Condition = {
  Id: number
  Type: string
  NeedNum: number
  LimitParams: { Key: string; Value: string }[]
}
type Play = {
  Id: number
  LevelId: number
  LevelPlayEntityId: number
  Type: string
  LevelPlayMark?: { MarkId: number }
  LevelPlayActive?: { ActiveType: number; ActiveCondition?: unknown }
  LevelPlayOpenCondition?: { Type?: number; Conditions?: { Type: string }[] }
}
type Activity = { Id: number; OpenType: number; PermanentSort: number; Title: string; Desc: string }
type Link = {
  MarkId: number
  ActivityId: number
  ConditionGroupId?: number
  IsWorldMapShowMark?: boolean
}
type Mark = {
  MarkTitle: string
  MarkDesc: string
  ObjectType: number
  MarkId: number
  MapId: number
  EntityConfigId: number
  RelativeId: number
  RelativeType: number
  ShowCondition: number
}
export type Floor = {
  Id: number
  GroupId: number
  MapId: number
  Floor: number
  FloorName: string
  Area: number[]
  ConditionId: number
}

function floorKey(f: Floor) {
  return f.Floor + '/' + f.GroupId
}

export function floorRules(floors: Floor[]) {
  const index = new Map(floors.map((f) => [f.Id, f]))
  return (mapId: number, id: number, areaId: number, links: number[]) => {
    const declared = index.get(id)
    const direct = declared?.MapId === mapId ? declared : undefined
    const inArea = floors.filter((f) => f.MapId === mapId && f.Area.includes(areaId))
    const area = inArea.length === 1 ? inArea[0] : undefined
    // Area volumes can span several floors. Never override a mark's own floor
    // or reassign an explicit cross-map reference to the marker's current map.
    const chosen = id ? direct : area
    return {
      levelId: chosen ? floorKey(chosen) : null,
      floorSource: id ? (direct ? 'direct' : 'foreign') : area ? 'area' : 'none',
      areaFloorId: area?.Id,
      floorConflict: !!(direct && area && area.Id !== direct.Id),
      floorCondition: chosen?.ConditionId,
      connected: links.map((link) => {
        const f = index.get(link)
        return { id: link, mapId: f?.MapId, levelId: f ? floorKey(f) : null }
      }),
    } as const
  }
}

export async function loadMarkRules(table: Table) {
  const sources = [
    'BossRushActivity/bossrushmapmark',
    'FarmGold/farmgoldmapmark',
    'TowerDefense/towerdefencemapmark',
    'CorniceChallenge/cornicechallenge',
    'activity/dreamlinkworldrun',
    'map/mapperiodicactivity',
    'DangoAbyss/abyssactivity',
    'HonamiStory/honamistoryactivity',
    'DiceGame/dicegamenpc',
    'PhantomBattle/phantombattlechallenge',
    'LineCross/linecrossactivity',
  ]
  const [
    groups,
    conditions,
    plays,
    activities,
    dreamLinks,
    strongholds,
    challengeLevels,
    photoTraces,
    photoActivities,
    detections,
    fishing,
    ports,
    entrances,
    moonActivities,
    preheatQuests,
    bindings,
  ] = await Promise.all([
    table<Group>('bin-conditiongroup', 'BinData/condition/conditiongroup.json'),
    table<Condition>('bin-condition', 'BinData/condition/condition.json'),
    table<{ LevelPlayId: number; Data: Play }>(
      'bin-levelplaydata',
      'BinData/LevelPlayData/levelplaydata.json',
    ),
    table<Activity>('bin-activity', 'BinData/activity/activity.json'),
    table<{ Id: number; DreamLinkTeleportMarkId: number }>(
      'bin-roguewhitecat',
      'BinData/activity/roguewhitecat.json',
    ),
    table<{ MarkId: number; ChallengeLevelId: number }>(
      'bin-flagstronghold',
      'BinData/FlagChallenge/flagstronghold.json',
    ),
    table<{ Id: number; ActivityId: number }>(
      'bin-flagchallengelevel',
      'BinData/FlagChallenge/flagchallengelevel.json',
    ),
    table<{ TopicID: number; TraceMarkId: number; TraceEntityId: number }>(
      'bin-photomemorycollect',
      'BinData/FragmentMemory/photomemorycollect.json',
    ),
    table<{ Id: number; TopicId: number }>(
      'bin-photomemoryactivity',
      'BinData/FragmentMemory/photomemoryactivity.json',
    ),
    table<{ MarkId: number; DangerType: number; NightMareDetectionId: number }>(
      'bin-monsterdetection',
      'BinData/adventure_detect/monsterdetection.json',
    ),
    table<{ ActivityId: number }>('bin-fishingactivity', 'BinData/Fishing/fishingactivity.json'),
    table<{ MarkId: number }>('bin-fishingport', 'BinData/Fishing/fishingport.json'),
    table<{ Id: number; MarkId: number; TeleportEntityConfigId: number }>(
      'bin-instancedungeonentrance',
      'BinData/instance_dungeon/instancedungeonentrance.json',
    ),
    table<{ Id: number; FocusMarkId: number }>(
      'bin-trackmoonactivity',
      'BinData/TrackMoonActivity/trackmoonactivity.json',
    ),
    table<{ ActivityId: number; QuestId: number }>(
      'bin-feixuepreheat',
      'BinData/FeiXuePreheat_db/feixuepreheat.json',
    ),
    Promise.all(
      sources.map(async (path) => {
        const source = path.split('/')[1]
        const rows = await table<Link>('bin-' + source, 'BinData/' + path + '.json')
        return rows.filter((row) => row.MarkId > 0).map((row) => ({ ...row, source }))
      }),
    ),
  ])
  const groupById = new Map(groups.map((g) => [g.Id, g]))
  const conditionById = new Map(conditions.map((c) => [c.Id, c]))
  const playById = new Map(plays.map((t) => [t.LevelPlayId, t.Data]))
  const activityById = new Map(activities.map((t) => [t.Id, t]))
  const bosses = new Set(
    detections.filter((d) => d.DangerType === 2 || d.DangerType === 3).map((d) => d.MarkId),
  )
  const weekly = new Set(
    detections.filter((d) => d.DangerType === 3 && !d.NightMareDetectionId).map((d) => d.MarkId),
  )
  const links: (Link & { source: string })[] = bindings.flat()
  for (const t of moonActivities)
    if (t.FocusMarkId)
      links.push({ MarkId: t.FocusMarkId, ActivityId: t.Id, source: 'trackmoonactivity' })
  for (const port of ports)
    links.push({ MarkId: port.MarkId, ActivityId: fishing[0].ActivityId, source: 'fishingport' })
  for (const t of dreamLinks)
    links.push({ MarkId: t.DreamLinkTeleportMarkId, ActivityId: t.Id, source: 'roguewhitecat' })

  // The stronghold's battle entity and its world icon are separate entities.
  for (const t of strongholds) {
    const level = challengeLevels.find((l) => l.Id === t.ChallengeLevelId)
    if (level)
      links.push({ MarkId: t.MarkId, ActivityId: level.ActivityId, source: 'flagstronghold' })
  }
  function photoActivity(markId: number, entityId: number) {
    const trace = photoTraces.find(
      (t) => t.TraceMarkId && t.TraceMarkId === markId && t.TraceEntityId === entityId,
    )
    if (!trace) return
    return photoActivities.find((a) => a.TopicId === trace.TopicID)?.Id
  }
  function resolve(id: number) {
    const g = groupById.get(id)
    if (!g) return { id, relation: null, conditions: [], complete: false }
    const entries = g.GroupId.flatMap((i) => conditionById.get(i) ?? [])
    return {
      id,
      relation: g.Relation,
      conditions: entries,
      complete: entries.length > 0 && entries.length === g.GroupId.length,
    }
  }
  function forMark(m: Mark, questIds: number[], teleportMarkId?: number) {
    // Only positive values reference condition groups. Both beacons and
    // event challenges use -2, so it cannot decide persistence on its own.
    const show = m.ShowCondition > 0 ? resolve(m.ShowCondition) : null
    const play = playById.get(m.RelativeId)
    const linked =
      play?.LevelId === m.MapId &&
      (m.RelativeType === 1 ||
        play.LevelPlayEntityId === m.EntityConfigId ||
        play.LevelPlayMark?.MarkId === m.MarkId)
    const gameplay = linked
      ? {
          id: play.Id,
          type: play.Type,
          active: play.LevelPlayActive,
          open: play.LevelPlayOpenCondition,
        }
      : null
    const refs = links.filter((t) => t.MarkId === m.MarkId)
    // A secondary icon may point to the activity's focus mark through
    // its own teleport component, without having a teleporter row itself.
    if (teleportMarkId && teleportMarkId !== m.MarkId) {
      for (const activity of moonActivities)
        if (activity.FocusMarkId === teleportMarkId)
          refs.push({
            MarkId: m.MarkId,
            ActivityId: activity.Id,
            source: 'trackmoonactivityTeleport',
          })
    }
    for (const c of show?.conditions ?? []) {
      for (const param of c.LimitParams)
        if (param.Key === 'ActivityId')
          refs.push({ MarkId: m.MarkId, ActivityId: Number(param.Value), source: c.Type })
    }
    for (const quest of preheatQuests) {
      if (questIds.includes(quest.QuestId))
        refs.push({ MarkId: m.MarkId, ActivityId: quest.ActivityId, source: 'feixuepreheat' })
    }
    // Keep all matches when multiple editions share the same pair of resource IDs.
    if (!refs.length && m.ObjectType === 6 && m.MarkTitle && m.MarkDesc) {
      for (const a of activities)
        if (a.Title === m.MarkTitle && a.Desc === m.MarkDesc)
          refs.push({ MarkId: m.MarkId, ActivityId: a.Id, source: 'activityTextIds' })
    }
    // A retired entrance can share the same dungeon ID with its successor.
    const dungeonEntrance =
      m.RelativeId > 0 &&
      entrances.some(
        (e) =>
          e.Id === m.RelativeId &&
          e.MarkId === m.MarkId &&
          e.TeleportEntityConfigId === m.EntityConfigId,
      )
    const linkedActivities = refs.map((t) => {
      const activity = activityById.get(t.ActivityId)
      return {
        id: t.ActivityId,
        source: t.source,
        title: activity?.Title,
        openType: activity?.OpenType,
        permanentSort: activity?.PermanentSort,
        condition: t.ConditionGroupId ? resolve(t.ConditionGroupId) : null,
      }
    })
    return {
      show,
      gameplay,
      dungeonEntrance,
      activities: linkedActivities,
      worldMapHidden: refs.some((r) => r.IsWorldMapShowMark === false),
      boss: bosses.has(m.MarkId),
      weekly: weekly.has(m.MarkId),
    }
  }
  return { forMark, photoActivity }
}

type Variant = ReturnType<Awaited<ReturnType<typeof loadMarkRules>>['forMark']> & {
  createOnStart: boolean
  fixedNpc: boolean
  transfer: { type: number } | null
  mapShow: number
}

export function navigationPointType(m: Pick<Variant, 'weekly' | 'boss' | 'transfer'>) {
  if (m.weekly) return 'weekly-boss'
  if (m.boss) return 'normal-boss'
  if (m.transfer?.type === 1) return 'central-beacon'
  if (m.transfer?.type === 2) return 'small-beacon'
  return 'landmark'
}

export function completedShowCondition(
  show: Variant['show'],
  activities: Variant['activities'] = [],
) {
  if (!show) return true
  if (!show.complete) return false
  const satisfied = (condition: Condition) => {
    switch (condition.Type) {
      case 'CheckLevel':
      case 'InfrRoadComplete':
      case 'Record':
        return true
      case 'MapTravelLevel':
        return activities.some((a) => a.source === condition.Type && (a.permanentSort ?? 0) > 0)
      case 'NewQuestState':
      case 'NewQuestStepState':
        return condition.LimitParams.some((p) => p.Key === 'State' && p.Value === '3')
      default:
        return false
    }
  }
  return show.relation === 1
    ? show.conditions.some(satisfied)
    : show.relation === 0 && show.conditions.every(satisfied)
}

// Evaluate a single variant before deduplication. A different variant on the
// same entity must not lend it a display flag or a permanent unlock.
export function markExclusion(
  m: Variant & {
    objectType: number
    subType: number
    finishShow: number
    finishTextId?: string
    showCondition: number
  },
) {
  if (!m.createOnStart) return 'runtime'
  if (m.mapShow !== 3 || m.worldMapHidden) return 'otherDisplay'
  if (!completedShowCondition(m.show, m.activities)) return 'condition'
  // Periodic modes rotate rewards at a fixed entrance. Other activities
  // need a permanent listing in the activity table.
  if (m.activities.length)
    return m.activities.every(
      (a) => a.source === 'mapperiodicactivity' || (a.permanentSort ?? 0) > 0,
    )
      ? undefined
      : 'activity'
  if (m.gameplay?.active?.ActiveType === 2) return 'activity'
  if (m.finishShow === 1 || m.finishTextId) return
  if (m.boss || m.objectType === 5) return
  switch (m.objectType) {
    case 6: // facilities, transit stations and unlocked dungeon entrances
      if (m.gameplay?.type === 'HighSpeedMovement') return
      if (m.subType === 0 && !m.gameplay) return
      if (m.subType === 4 && (m.dungeonEntrance || m.showCondition > 0)) return
      return 'conditionalEntrance'
    case 8: // fixed vendors, not encounter or quest NPCs
      if (m.subType === 0 && (m.transfer || m.fixedNpc)) return
      if (m.subType === 5 && m.gameplay?.type === 'SpecialElite') return
      return 'encounter'
    case 19: // repeatable combat destinations and settlements
    case 26: // level entrances
    case 29: // world gameplay including completed exploration challenges
    case 42: // dream challenges
    case 51: // collection turn-in
    case 54: // darts
    case 58: // bounty board
      return
    default:
      return 'noPersistentMark'
  }
}
