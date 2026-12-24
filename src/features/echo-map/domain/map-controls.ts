import { pointIndex } from './point-index.ts'
import { hasGravityMap, matchesGravity } from './gravity.ts'
import type { MapDataset, MapStateDefinition, RoutePlanResult, GravityType } from './types.ts'
import { pointRegionResolver } from './point-region.ts'
import type { MapScope, Session } from './session.ts'

export function mapStateName(dataset: Pick<MapDataset, 'states'>, stateId: number): string {
  const state = dataset.states.find(({ id }) => id === stateId)
  return state?.name ?? String(stateId)
}

export function mapRouteGroups(
  plan: RoutePlanResult | null,
  scope: Pick<MapScope, 'stateId' | 'gravity'>,
) {
  return (
    plan?.groups.filter((g) => g.stateId === scope.stateId && g.gravityType === scope.gravity) ?? []
  )
}

export function visibleRoutes(
  plan: RoutePlanResult | null,
  scope: MapScope & Pick<Session, 'hideOtherFloorEchoes'>,
) {
  const showAll = scope.levelId === null && !scope.hideOtherFloorEchoes
  return mapRouteGroups(plan, scope)
    .filter((g) => showAll || g.levelId === scope.levelId)
    .map((g) => g.route)
}
export function nearbyFloors(
  state: MapStateDefinition,
  nearby: string[],
  selected: string | null,
  requested?: string,
) {
  return state.layeredMaps.filter(
    (group) =>
      nearby.includes(group.id) ||
      group.floors.some((f) => f.id === selected || f.id === requested),
  )
}
type Entry = { value: string; label: string }
type Group = Entry & { children?: Entry[] }
export function navigationOptions(d: MapDataset): (Entry & { children: Group[] })[] {
  const labels = new Map(d.regionLabels.map((l) => [l.id, l]))
  const destinations = (ids: string[]) =>
    ids.flatMap((id) => {
      const label = labels.get(id)
      return label ? [{ value: '@' + id, label: label.name }] : []
    })
  const newFederationId = 5
  const countries = d.mapNavigation.toSorted(
    (a, b) => Number(b.id === newFederationId) - Number(a.id === newFederationId),
  )
  return countries.map((country) => ({
    value: 'country-' + country.id,
    label: country.name,
    children: country.groups.length
      ? country.groups.map((g) => ({
          value: country.id + '-' + g.id,
          label: g.name,
          children: destinations(g.regionIds),
        }))
      : destinations(country.regionIds),
  }))
}
export function currentSection(
  d: MapDataset,
  state: MapStateDefinition,
  center?: [number, number],
) {
  const [l, b, r, t] = state.tileExtent.extent
  const region = pointRegionResolver(d)(state.id, center ?? [(l + r) / 2, (b + t) / 2])
  if (!region) return null
  return {
    id: `${state.id}:${region.id}`,
    name: region.name,
    path: [
      'country-' + region.countryId,
      ...(region.groupId === null ? [] : [region.countryId + '-' + region.groupId]),
    ],
  }
}
export function regionDestination(d: MapDataset, id: string, current: MapScope) {
  const region = d.regionLabels.find((r) => '@' + r.id === id)
  if (!region || region.level !== 2) return
  const { stateId } = region
  const gravity: GravityType = current.stateId === stateId ? current.gravity : 1
  return {
    stateId,
    gravity,
    levelId: null,
    focus: {
      center: [region.coordinate.mapX, region.coordinate.mapY] as [number, number],
    },
  }
}
function currentGravity(data: MapDataset, scope: MapScope) {
  const state = data.states.find((s) => s.id === scope.stateId)
  return hasGravityMap(state) ? scope.gravity : null
}

export function visibleEchoes(
  data: MapDataset,
  scope: MapScope & Pick<Session, 'hideOtherFloorEchoes'>,
  ids: ReadonlySet<string>,
) {
  if (!ids.size) return []
  const gravity = currentGravity(data, scope)
  return pointIndex(data)
    .locationsOn(scope.stateId)
    .filter(
      (p) =>
        matchesGravity(p.gravityType, gravity) &&
        (!scope.hideOtherFloorEchoes || p.levelId === null || p.levelId === scope.levelId) &&
        p.members.some((m) => ids.has(m.echoId)),
    )
}

export function visibleNavigation(data: MapDataset, scope: MapScope & Pick<Session, 'hideLocal'>) {
  const gravity = currentGravity(data, scope)
  return pointIndex(data)
    .navigationOn(scope.stateId)
    .filter(
      (p) =>
        matchesGravity(p.gravityType, gravity) && (!scope.hideLocal || p.mode === 'fast-travel'),
    )
}
