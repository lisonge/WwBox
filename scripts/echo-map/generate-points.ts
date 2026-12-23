import { buildMapRegions } from './lib/game/map-regions.ts'
import { join } from 'node:path'
import { extractMapMarks, table } from './lib/game/extract-map-marks.ts'
import { extractSpawns } from './lib/game/extract-echo-spawns.ts'
import { groupEchoSpawns } from './lib/game/group-echo-spawns.ts'
import { floorRules, navigationPointType } from './lib/game/map-mark-rules.ts'
import { projectPath, readJson, writeJson } from './lib/files.ts'
import { gameRevision } from './lib/game-source.ts'
import { exportMarkerIcons } from './lib/map/marker-icons.ts'
import { officialToMapCoordinate } from '#src/features/echo-map/domain/projection.ts'
import type {
  MapStateDefinition,
  GameCoordinate,
  GravityType,
  RouteConnector,
  EchoMapLocation,
  NavigationPoint,
} from '#src/features/echo-map/domain/types.ts'
import { gameCatalog } from '#src/features/echo-map/data/static-data.ts'

const client =
  process.env.WUWA_CLIENT ?? 'C:/Program Files/Wuthering Waves/Wuthering Waves Game/Client'
if (gameCatalog.source.gameRevision !== gameRevision)
  throw Error('Refresh Echo catalog with pnpm map:game before generating points')
const { states } = await readJson<{ states: MapStateDefinition[] }>(
  projectPath('public', 'data', 'map-data.json'),
)
const mapIds = new Set(states.map((s) => s.id))
const gravityMaps = new Set(states.filter((s) => s.gravityTiles.length).map((s) => s.id))
const tiles = new Set(
  states.flatMap((s) => s.layeredMaps.flatMap((l) => l.floors.map((f) => s.id + '/' + f.id))),
)
const marks = await extractMapMarks(client, states)
const spawns = extractSpawns(client, mapIds, gameCatalog.echoes, marks.preview)
const { areas, names, floors, preview } = marks
const areaById = new Map(areas.map((a) => [a.AreaId, a]))
const floorFor = floorRules(floors)
const text = (id: string) => {
  const value = names.get(id)
  if (!value) throw Error('Missing map text: ' + id)
  return value
}
const coordinate = (p: GameCoordinate) => officialToMapCoordinate(p.x * 100, p.y * 100)
function base(
  stateId: number,
  areaId: number,
  levelId: string | null,
  reversed: boolean,
  p: GameCoordinate,
) {
  const gravityType: GravityType | null = gravityMaps.has(stateId) ? (reversed ? 2 : 1) : null
  return {
    stateId,
    countryId: areaById.get(areaId)?.CountryId ?? null,
    levelId: levelId && tiles.has(stateId + '/' + levelId) ? levelId : null,
    gravityType,
    coordinate: coordinate(p),
    gameCoordinate: { x: p.x, y: p.y, z: p.z },
  }
}

// Match official tile groups to game labels once during generation.
const index: Record<string, string> = {}
const order: Record<string, number> = {}
const dungeons = await table<{ Id: number; MapConfigId: number; MapName: string }>(
  'bin-instancedungeon',
  'BinData/instance_dungeon/instancedungeon.json',
)
for (const s of states) {
  const world = dungeons.find((d) => d.Id === s.id && d.MapConfigId === s.id)
  if (!world?.MapName) throw Error('Missing game map title ' + s.id)
  index['state:' + s.id] = s.id === 8 ? 'MapFloor_Raw' : world.MapName
  for (const layer of s.layeredMaps) {
    const rows = floors
      .filter((f) => f.MapId === s.id && f.GroupId === Number(layer.id) && f.Floor !== 0)
      .sort((a, b) => a.Id - b.Id)
    if (!rows.length) throw Error('Missing game floors ' + layer.id)
    // An area can contain several floor groups. Bind its title only when
    // these floors represent the entire area and have no separate destination.
    const members = new Set(rows.flatMap((f) => f.Area))
    const areaRows = rows.map((f) =>
      f.Area.map((id) => areaById.get(id)).find((a) => a?.Title === f.FloorName),
    )
    const roots = areaRows.filter((a) => a && !members.has(a.Father))
    const parent = roots[0] && areaById.get(roots[0].Father)
    const separateDestination =
      areaRows[0]?.DeliveryMarkId &&
      areaRows.every((a) => a?.DeliveryMarkId === areaRows[0]?.DeliveryMarkId)
    const wholeArea =
      rows.length > 1 &&
      parent &&
      parent.MapConfigId === s.id &&
      !separateDestination &&
      areaRows.every(Boolean) &&
      roots.every((a) => a?.Father === parent.AreaId) &&
      areas.filter((a) => a.Father === parent.AreaId).every((a) => members.has(a.AreaId))
    const containingFloor = rows.find((f) =>
      f.Area.some((id) => areaRows.every((a) => a?.Father === id)),
    )
    index['layer:' + layer.id] = wholeArea ? parent.Title : (containingFloor ?? rows[0]).FloorName
    for (const floor of layer.floors) {
      // Some tile sets split a single game floor into multiple overlays.
      const row =
        rows.find((r) => r.Floor + '/' + r.GroupId === floor.id) ??
        (rows.length === 1 ? rows[0] : undefined)
      if (!row) throw Error('Missing game floor ' + floor.id)
      index['floor:' + floor.id] = row.FloorName
      order[floor.id] = row.Id
    }
  }
}

const { regionLabels, mapNavigation } = buildMapRegions(marks)

const { beforeMerge, groups } = groupEchoSpawns(
  spawns.wild.map((row) => ({
    ...row,
    levelId: floorFor(row.stateId, 0, row.areaId, []).levelId,
    inverted: gravityMaps.has(row.stateId) && row.inverted,
  })),
)
const echoLocations: EchoMapLocation[] = groups.map(({ anchor, rows }) => {
  const members = new Map<string, number>()
  for (const r of rows) members.set(r.echoId, (members.get(r.echoId) ?? 0) + 1)
  const { stateId, areaId, levelId, entityId } = anchor
  return {
    ...base(stateId, areaId, levelId, anchor.inverted, anchor),
    id: 'spawn-' + stateId + '-' + entityId,
    entityIds: rows.map((r) => r.entityId),
    members: [...members].map(([echoId, count]) => ({ echoId, count })),
    typeName: '',
    iconUrl: '',
  }
})
const icons = await exportMarkerIcons(preview)
const connectors: RouteConnector[] = []
const navigationPoints = preview.map((r): NavigationPoint => {
  const id = 'mark-' + r.markId
  const textId = r.textId
  const icon = r.icon!
  const transfer =
    r.transfer && !r.transfer.disabled && r.transfer.stateId === r.stateId ? r.transfer : null
  const typeName = text(textId)
  const pointType = navigationPointType(r)
  const entry = base(
    r.stateId,
    r.areaId,
    r.levelId,
    r.gravity === 2 || (!r.gravity && r.inverted),
    r.coordinate,
  )
  const links = r.connected.map((t) => (t.levelId?.startsWith('0/') ? null : t.levelId))
  // A challenge can span two floors without providing a passage between them.
  if (
    r.objectType === 26 &&
    links.length === 2 &&
    links[0] !== links[1] &&
    r.connected.every((t) => t.mapId === r.stateId) &&
    links.every((l) => l === null || tiles.has(r.stateId + '/' + l))
  ) {
    // The marker defines one shared portal, with no measured transition delay.
    connectors.push({
      id,
      name: typeName,
      stateId: r.stateId,
      fromLevelId: links[0],
      toLevelId: links[1],
      from: r.coordinate,
      to: r.coordinate,
      traversalCost: 0,
    })
  }
  return {
    ...entry,
    id,
    textId,
    typeName,
    pointType,
    typeId: icon,
    iconUrl: icons.get(icon)!,
    kind: r.boss ? 'boss' : r.connected.length ? 'entrance' : 'landmark',
    mode: transfer ? 'fast-travel' : r.connected.length ? 'entrance' : 'landmark',
    ...(transfer ? { teleportCoordinate: transfer.arrival } : {}),
  }
})
// Settlements have an independent daily roster. Use one destination at the
// corresponding permanent marker, even if several selected species occur there.
for (const { markId: gameId, kind, limit, members } of spawns.settlements) {
  const markId = 'mark-' + gameId
  const {
    stateId,
    countryId,
    levelId,
    gravityType,
    coordinate,
    gameCoordinate,
    typeName,
    iconUrl,
  } = navigationPoints.find((m) => m.id === markId)!
  echoLocations.push({
    stateId,
    countryId,
    levelId,
    gravityType,
    coordinate,
    gameCoordinate,
    typeName,
    iconUrl,
    id: 'target-' + markId,
    markId,
    entityIds: [],
    settlement: { kind, dailyLimit: limit },
    members: members.map(({ echoId, count }) => ({ echoId, count })),
  })
}
// Boss detection and reward previews describe navigation, not daily C1/C3 spawns.
const data = {
  gameRevision,
  echoLocations,
  navigationPoints,
  connectors,
  regionLabels,
  mapNavigation,
}
function counts(values: (string | undefined)[]) {
  const result: Record<string, number> = {}
  for (const value of values) if (value) result[value] = (result[value] ?? 0) + 1
  return result
}
const summary = {
  gameRevision,
  covered: new Set(echoLocations.flatMap((p) => p.members.map((m) => m.echoId))).size,
  weekly: preview.filter((m) => m.weekly).length,
  missingIcons: navigationPoints.filter((p) => !p.iconUrl).length,
  packages: marks.packages,
  filters: spawns.filters,
  unmapped: spawns.unmapped.length,
  entities: spawns.wild.length,
  settlements: spawns.settlements.length,
  echoes: new Set(spawns.wild.map((e) => e.echoId)).size,
  groupsBeforeSpatialMerge: beforeMerge,
  groups: groups.length,
  dailySources: counts(spawns.wild.map((r) => r.daily)),
  landmarks: navigationPoints.length,
  teleports: navigationPoints.filter((p) => p.teleportCoordinate).length,
  connectors: connectors.length,
  regions: regionLabels.length,
  excludedMarkers: counts(marks.candidates.map((m) => m.exclusion)),
  excludedDynamic: marks.dynamics.length,
}
await writeJson(
  join('artifacts', 'map-marks', 'extraction.json'),
  {
    summary,
    settlements: spawns.settlements,
    unmapped: spawns.unmapped,
    unresolved: marks.unresolved,
    dynamic: marks.dynamics,
    markers: marks.candidates,
  },
  { compact: true },
)
await writeJson(
  projectPath('data', 'generated', 'map-text-ids.json'),
  { index, order },
  { compact: true },
)
await writeJson(projectPath('public', 'data', 'game-points.json'), data, { compact: true })
console.log(summary)
