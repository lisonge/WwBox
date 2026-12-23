import { readGameTable as table } from '../local-resources.ts'
export { readGameTable as table } from '../local-resources.ts'
import {
  createFloorCoverage,
  floorsAtCoordinate,
} from '#src/features/echo-map/domain/floor-coverage.ts'
import { gameToMapCoordinate } from '#src/features/echo-map/domain/projection.ts'
import type { MapStateDefinition } from '#src/features/echo-map/domain/types.ts'
import { readMapEntities } from './map-entities.ts'
import { floorRules, loadMarkRules, markExclusion, type Floor } from './map-mark-rules.ts'

type Mark = {
  MarkId: number
  MapId: number
  EntityConfigId: number
  MarkTitle: string
  MarkDesc: string
  ObjectType: number
  RelativeSubType: number
  RelativeId: number
  RelativeType: number
  ConnetMultiMapFloorId: number[]
  MultiFloorShowCondition: number
  FogHide: number
  FogShow: number
  FinishIsShow: number
  ShowRange: number[]
  UnlockMarkPic: string
  LockMarkPic: string
  MultiMapFloorId: number
  GravityFlip: number
  ShowCondition: number
  CreateOnStart: number
  MapShow: number
  EnableQuickTransfer: number
  MarkVector: { X: number; Y: number; Z: number }
}
type Teleporter = { Id: number; MapId: number; TeleportEntityConfigId: number; Type: number }
type DynamicMark = Pick<
  Mark,
  | 'MarkId'
  | 'MapId'
  | 'EntityConfigId'
  | 'MarkTitle'
  | 'UnlockMarkPic'
  | 'ObjectType'
  | 'ShowCondition'
  | 'MapShow'
>
export async function extractMapMarks(client: string, states: MapStateDefinition[]) {
  const [areas, worldStates, countries] = await Promise.all([
    table<{
      Father: number
      AreaId: number
      Title: string
      CountryId: number
      StateId: number
      DeliveryMarkId: number
      SortIndex: number
      Level: number
      MapConfigId: number
    }>('bin-area', 'BinData/area/area.json'),
    table<{ StateId: number; CountryId: string; StateName: string; SortIndex: number }>(
      'bin-state',
      'BinData/area/state.json',
    ),
    table<{ Id: number; Title: string }>('bin-country', 'BinData/influence/country.json'),
  ])
  const [marks, teleporters, floors, rules, dynamicMarks, strings] = await Promise.all([
    table<Mark>('bin-mapmark', 'BinData/map_mark/mapmark.json'),
    table<Teleporter>('bin-teleporter', 'BinData/teleporter/teleporter.json'),
    table<Floor>('bin-multimap', 'BinData/map/multimap.json'),
    loadMarkRules(table),
    table<DynamicMark>('bin-dynamicmapmark', 'BinData/map_mark/dynamicmapmark.json'),
    table<{ Id: string; Content: string }>(
      'zh-Hans-multi_text',
      'Textmaps/zh-Hans/multi_text/MultiText.json',
    ),
  ])
  const names = new Map(strings.map((r) => [r.Id, r.Content]))

  const coverage = new Map(states.map((s) => [s.id, createFloorCoverage(s)]))
  const world = new Set(coverage.keys())
  const selected = marks.filter((m) => world.has(m.MapId))
  const dynamic = dynamicMarks.filter((m) => world.has(m.MapId))
  const references = new Set([...selected, ...dynamic].map((m) => m.MapId + '/' + m.EntityConfigId))
  for (const t of teleporters)
    if (world.has(t.MapId)) references.add(t.MapId + '/' + t.TeleportEntityConfigId)
  const { entities, packages } = readMapEntities(client, references)
  const teleById = new Map(teleporters.map((t) => [t.Id, t]))
  const floorFor = floorRules(floors)
  const sprite = (path: string) => path.split('.').at(-1)
  const rawMarkers = selected
    .flatMap((m) => {
      const marker = entities.get(m.MapId + '/' + m.EntityConfigId)
      if (!marker) return []
      // An entrance and a teleport destination are often different entities.
      // Multiple game marks can share the same destination and component ID.
      const tel = teleById.get(m.MarkId)
      const component = marker.teleport && teleById.get(marker.teleport.componentId)
      const teleportMarkId =
        component?.MapId === m.MapId && component.TeleportEntityConfigId === m.EntityConfigId
          ? component.Id
          : undefined
      const target = tel ? entities.get(tel.MapId + '/' + tel.TeleportEntityConfigId) : undefined
      return [
        {
          markId: m.MarkId,
          stateId: m.MapId,
          entityId: m.EntityConfigId,
          areaId: marker.areaId,
          coordinate: marker.coordinate,
          blueprint: marker.blueprint,
          hidden: marker.hidden,
          inverted: marker.inverted,
          patch: marker.patch,
          textId: m.MarkTitle,
          name: names.get(m.MarkTitle) ?? '',
          icon: sprite(m.UnlockMarkPic),
          texture: m.UnlockMarkPic,
          lockedIcon: sprite(m.LockMarkPic),
          objectType: m.ObjectType,
          relativeType: m.RelativeType,
          relativeId: m.RelativeId,
          subType: m.RelativeSubType,
          gravity: m.GravityFlip,
          floorId: m.MultiMapFloorId,
          ...floorFor(m.MapId, m.MultiMapFloorId, marker.areaId, m.ConnetMultiMapFloorId),
          fixedNpc: marker.fixedNpc,
          questIds: marker.questIds,
          teleportMarkId,
          ...rules.forMark(m, marker.questIds, teleportMarkId),
          coverageLevels: floorsAtCoordinate(
            coverage.get(m.MapId)!,
            gameToMapCoordinate(marker.coordinate.x, marker.coordinate.y),
          ).map((f) => f.id),
          multiFloorShow: m.MultiFloorShowCondition,
          fogHide: m.FogHide,
          fogShow: m.FogShow,
          finishShow: m.FinishIsShow,
          // Some entrances switch to a dedicated map description on completion.
          finishTextId: m.MarkDesc.split('|')[1] || undefined,
          showRange: m.ShowRange,
          createOnStart: !!m.CreateOnStart,
          showCondition: m.ShowCondition,
          mapShow: m.MapShow,
          quick: !!m.EnableQuickTransfer,
          transfer:
            tel && target?.teleport
              ? {
                  stateId: target.stateId,
                  entityId: target.entityId,
                  type: tel.Type,
                  hidden: target.hidden,
                  patch: target.patch,
                  ...target.teleport,
                }
              : null,
        },
      ]
    })
    .map((m) => ({ ...m, exclusion: markExclusion(m) }))
  // Region labels use a fixed map vector, not a navigable world entity.
  const resolvedIds = new Set(rawMarkers.map((r) => r.markId))
  const labels = selected
    .filter((m) => !m.EntityConfigId && m.ObjectType === 1 && (m.MarkVector.X || m.MarkVector.Y))
    .map((m) => ({
      stateId: m.MapId,
      markId: m.MarkId,
      textId: m.MarkTitle,
      name: names.get(m.MarkTitle) ?? '',
      coordinate: { x: m.MarkVector.X / 100, y: m.MarkVector.Y / 100, z: m.MarkVector.Z / 100 },
      floorId: m.MultiMapFloorId,
    }))
  for (const label of labels) resolvedIds.add(label.markId)
  const unresolved = selected.filter((m) => !resolvedIds.has(m.MarkId))
  // A beacon can have several conditional map marks. Only combine identical
  // display identities on the same entity, preserving each variant for inspection.
  const groups = new Map<string, typeof rawMarkers>()
  for (const r of rawMarkers) {
    const key = JSON.stringify([
      r.stateId,
      r.entityId,
      r.textId || r.markId,
      r.objectType,
      r.relativeType,
      r.subType,
      r.relativeId,
      r.floorId,
      r.gravity,
    ])
    const group = groups.get(key)
    if (group) group.push(r)
    else groups.set(key, [r])
  }
  const candidates = [...groups.values()].flatMap((group) => {
    const permanent = group.filter((r) => !r.exclusion)
    const choices = permanent.length ? permanent : group
    const targets = choices.filter((r) => r.transfer)
    if (targets.length > 1) return group.map((r) => ({ ...r, aliases: [] as number[] }))
    const primary = targets[0] ?? choices.find((r) => r.createOnStart) ?? choices[0]
    return [{ ...primary, aliases: group.filter((r) => r !== primary).map((r) => r.markId) }]
  })
  const dynamics = dynamic.map((m) => {
    const entity = entities.get(m.MapId + '/' + m.EntityConfigId)
    return {
      markId: m.MarkId,
      stateId: m.MapId,
      entityId: m.EntityConfigId,
      name: names.get(m.MarkTitle),
      textId: m.MarkTitle,
      icon: sprite(m.UnlockMarkPic),
      mapShow: m.MapShow,
      showCondition: m.ShowCondition,
      coordinate: entity?.coordinate,
      photoActivityId: rules.photoActivity(m.MarkId, m.EntityConfigId),
      staticIds: entity
        ? rawMarkers
            .filter((r) => r.stateId === m.MapId && r.entityId === m.EntityConfigId)
            .map((r) => r.markId)
        : [],
    }
  })
  const preview = candidates.filter((r) => r.textId && !r.exclusion)
  return {
    areas,
    worldStates,
    countries,
    names,
    floors,
    preview,
    labels,
    dynamics,
    unresolved,
    rawMarkers,
    candidates,
    packages,
  }
}
