import type {
  EchoMapLocation,
  GravityType,
  MapDataset,
  NavigationPoint,
  RoutePlanGroup,
} from '../domain/types.ts'
import { hasGravityMap } from '../domain/gravity.ts'
import { selectRouteStarts } from '../domain/explorer-selectors.ts'
import { groupLabel } from './route-labels.ts'
import type { MapScope } from '../domain/session.ts'

export interface RouteGroupCandidate extends Omit<RoutePlanGroup, 'route'> {
  locations: EchoMapLocation[]
  navigationPoints: NavigationPoint[]
}

export function routeGroupId(
  stateId: number,
  levelId: string | null,
  gravityType: GravityType,
): string {
  return `${stateId}:${levelId ?? 'base'}:${gravityType}`
}

function locationGravity(
  dataset: MapDataset,
  location: EchoMapLocation | NavigationPoint,
): GravityType {
  const state = dataset.states.find(({ id }) => id === location.stateId)
  return hasGravityMap(state) && location.gravityType === 2 ? 2 : 1
}

function contextOrder(
  dataset: MapDataset,
  group: Pick<RouteGroupCandidate, 'stateId' | 'levelId' | 'gravityType'>,
): [number, number, number] {
  const stateIndex = Math.max(
    0,
    dataset.states.findIndex(({ id }) => id === group.stateId),
  )
  const state = dataset.states[stateIndex]
  const floors = state?.layeredMaps.flatMap(({ floors: values }) => values) ?? []
  const floorIndex =
    group.levelId === null ? -1 : floors.findIndex(({ id }) => id === group.levelId)
  return [stateIndex, floorIndex, group.gravityType]
}

export function createRouteGroupCandidates(
  dataset: MapDataset,
  locations: readonly EchoMapLocation[],
  navigationPoints: readonly NavigationPoint[],
  activeEchoIds: ReadonlySet<string>,
): RouteGroupCandidate[] {
  const groups = new Map<string, RouteGroupCandidate>()
  const echoIdsByGroup = new Map<string, Set<string>>()
  for (const location of locations) {
    const members = location.members.filter(({ echoId }) => activeEchoIds.has(echoId))
    if (members.length === 0) continue
    const gravityType = locationGravity(dataset, location)
    const id = routeGroupId(location.stateId, location.levelId, gravityType)
    let group = groups.get(id)
    if (!group) {
      const names = groupLabel(dataset, location.stateId, location.levelId, gravityType)
      group = {
        id,
        stateId: location.stateId,
        levelId: location.levelId,
        gravityType,
        ...names,
        echoCount: 0,
        locations: [],
        navigationPoints: [],
      }
      groups.set(id, group)
      echoIdsByGroup.set(id, new Set())
    }
    for (const { echoId } of members) echoIdsByGroup.get(id)?.add(echoId)
    group.locations.push(location)
  }

  for (const group of groups.values()) {
    group.echoCount = echoIdsByGroup.get(group.id)?.size ?? 0
    const state = dataset.states.find(({ id }) => id === group.stateId)
    const linked = new Set<string | null>()
    for (const c of dataset.connectors) {
      if (c.stateId !== group.stateId) continue
      if (c.fromLevelId === group.levelId) linked.add(c.toLevelId)
      if (c.toLevelId === group.levelId) linked.add(c.fromLevelId)
    }
    group.navigationPoints = selectRouteStarts(
      navigationPoints.filter(
        (point) =>
          point.stateId === group.stateId &&
          (!hasGravityMap(state) || point.gravityType === group.gravityType),
      ),
      group.levelId,
      linked,
    )
  }

  return [...groups.values()].sort((left, right) => {
    const a = contextOrder(dataset, left)
    const b = contextOrder(dataset, right)
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
  })
}

export function preferredRouteGroup(groups: readonly RoutePlanGroup[], scope: MapScope) {
  const id = routeGroupId(scope.stateId, scope.levelId, scope.gravity)
  return (
    groups.find((g) => g.id === id) ??
    groups.find((g) => g.stateId === scope.stateId && g.gravityType === scope.gravity) ??
    groups.find((g) => g.stateId === scope.stateId) ??
    groups[0]
  )
}
