import { readGameTable } from '../echo-map/lib/local-resources.ts'
import type { PermanentGroup } from './permanent.ts'

// Quest RegionId and AreaId are different namespaces. Keep the original quest field.
export const regionKeys = {
  35: 'State_1_Title',
  44: 'State_8_Title',
  11: 'State_2_Title',
  39: 'Country_3_Title',
  36101: 'State_5_Title',
  4000: 'Country_5_Title',
} as const

type Area = { AreaId: number; Father: number; Title: string; Level: number; SortIndex: number }
type Entity = {
  MapId: number
  EntityId: number
  AreaId: number
  BlueprintType: string
  ComponentsData: {
    RewardComponent?: { RewardId?: number }
    BaseInfoComponent?: { TidName?: string }
  }
}
type Dungeon = {
  Id: number
  MapConfigId: number
  MapName: string
  EntranceEntities: { DungeonId: number; EntranceEntityId: number }[]
}
type Row = {
  Data: {
    Id: number
    Children?: string[]
    Reference?: string[]
    DungeonId?: number
    RegionId: number
  }
}
type Play = { LevelPlayId: number; Data: { LevelId: number; LevelPlayEntityId?: number } }
type QuestTarget = { track: Set<number>; places: Set<number>; maps: Set<number> }
const target = (): QuestTarget => ({ track: new Set(), places: new Set(), maps: new Set() })

function fallback(id: number) {
  if (id === 11) return 11
  if (id >= 2 && id <= 12) return 35
  if (id >= 13 && id <= 25) return 39
  return new Map([
    [26, 36101],
    [28, 44],
    [29, 4000],
  ]).get(id)
}

export async function locateQuests(rows: Row[]) {
  const areas = new Map(
    (await readGameTable<Area>('bin-area', 'BinData/area/area.json')).map((a) => [a.AreaId, a]),
  )
  function add(set: Set<number>, id: number) {
    let area = areas.get(id)
    while (area && area.Father > 1) area = areas.get(area.Father)
    if (!area) return
    const root = area.AreaId === 15 || area.AreaId === 40 ? 11 : area.AreaId
    if (Object.hasOwn(regionKeys, root)) set.add(root)
  }
  const mapNames = new Map(
    (
      await readGameTable<{ MapId: number; MapName: string }>(
        'bin-akimap',
        'BinData/map/akimap.json',
      )
    ).map((m) => [m.MapId, m.MapName]),
  )
  const dungeons = await readGameTable<Dungeon>(
    'bin-instancedungeon',
    'BinData/instance_dungeon/instancedungeon.json',
  )
  const dungeonRegions = new Map<number, Set<number>>()
  const refs = new Map<string, Set<number>[]>()
  function reference(key: string, set: Set<number>) {
    refs.set(key, [...(refs.get(key) ?? []), set])
  }
  for (const d of dungeons) {
    const places = new Set<number>()
    dungeonRegions.set(d.Id, places)
    for (const title of [d.MapName, mapNames.get(d.MapConfigId)]) {
      const match = title?.match(/^Area_(\d+)_Title$/)
      if (match) add(places, Number(match[1]))
    }
    for (const e of d.EntranceEntities)
      reference('e_' + e.DungeonId + '_' + e.EntranceEntityId, places)
  }
  const plays = new Map(
    (
      await readGameTable<Play>('bin-levelplaydata', 'BinData/LevelPlayData/levelplaydata.json')
    ).map((x) => [x.LevelPlayId, x.Data]),
  )
  const byId = new Map(rows.map(({ Data: q }) => [q.Id, q]))
  const targets = new Map(rows.map(({ Data: q }) => [q.Id, target()]))
  for (const { Data: q } of rows) {
    const t = targets.get(q.Id)!
    if (q.DungeonId) t.maps.add(q.DungeonId)
    for (const key of new Set([...(q.Children ?? []), ...(q.Reference ?? [])])) {
      if (key.startsWith('e_')) {
        reference(key, t.places)
        t.maps.add(Number(key.split('_')[1]))
      } else if (key.startsWith('l_')) {
        const play = plays.get(Number(key.split('_')[2]))
        if (play?.LevelPlayEntityId)
          reference('e_' + play.LevelId + '_' + play.LevelPlayEntityId, t.places)
      }
    }
  }
  const tracking = await readGameTable<{ Id: string; AreaList: number[] }>(
    'bin-areaquesttracking',
    'BinData/AreaQuestTracking/areaquesttracking.json',
  )
  for (const step of tracking) {
    const t = targets.get(parseInt(step.Id, 10))
    if (t) for (const id of step.AreaList) add(t.track, id)
  }
  // Resolve by map and entity together. Read one large shard at a time.
  const rewardChests = new Set<string>()
  const entities = new Map<string, { name?: string; area?: string }>()
  for (const part of [1, 2]) {
    const name = 'levelentityconfig_' + part
    for (const e of await readGameTable<Entity>(
      'bin-' + name,
      'BinData/level_entity/' + name + '.json',
    )) {
      const key = 'e_' + e.MapId + '_' + e.EntityId
      if (e.BlueprintType.startsWith('Treasure') && e.ComponentsData.RewardComponent?.RewardId)
        rewardChests.add(key)
      const sets = refs.get(key)
      if (!sets) continue
      for (const set of sets) add(set, e.AreaId)
      entities.set(key, {
        name: e.ComponentsData.BaseInfoComponent?.TidName,
        area: areas.get(e.AreaId)?.Title,
      })
    }
  }
  function regionFor(group: PermanentGroup) {
    const tracked = new Set<number>(),
      locations = new Set<number>()
    for (const id of [...group.requiredIds, ...group.alternativeIds]) {
      const t = targets.get(id)!
      for (const p of t.track) tracked.add(p)
      for (const p of t.places) locations.add(p)
      for (const map of t.maps) for (const p of dungeonRegions.get(map) ?? []) locations.add(p)
    }
    const candidates = [...new Set([...tracked, ...locations])].sort((a, b) => a - b)
    const original = fallback(byId.get(group.id)!.RegionId)
    // A cross-region story belongs to its configured chapter when possible.
    if (candidates.length === 1) return { displayRegionId: candidates[0] }
    const primary = original ?? (tracked.size === 1 ? [...tracked][0] : undefined)
    // This message-only quest refers to the academy and has no location entity.
    const displayRegionId = primary ?? (group.id === 192750006 ? 36101 : null)
    return { displayRegionId, locationRegionIds: candidates }
  }
  const mapAreas = [...areas.values()].filter((area) => area.Level === 2)
  return { regionFor, rewardChests, entities, mapAreas }
}
