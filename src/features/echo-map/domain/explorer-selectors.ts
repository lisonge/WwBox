import type {
  EchoDefinition,
  NavigationPoint,
  EchoMapLocation,
  GravityType,
  MapDataset,
} from './types.ts'
import { hasGravityMap, matchesGravity } from './gravity.ts'

export function selectEchoDefinitions(
  echoes: readonly EchoDefinition[],
  sonataIds: readonly string[],
  costs: readonly EchoDefinition['cost'][],
): EchoDefinition[] {
  const selectedSet = new Set(sonataIds)
  const selectedCosts = new Set(costs)
  return echoes.filter((echo) => {
    const matchesSonata = selectedSet.size === 0 || echo.sonataIds.some((id) => selectedSet.has(id))
    const matchesCost = selectedCosts.size === 0 || selectedCosts.has(echo.cost)
    return matchesSonata && matchesCost
  })
}

export function isRouteStart(location: NavigationPoint): boolean {
  return location.mode === 'fast-travel' && !!location.teleportCoordinate
}

export function selectRouteStarts(
  points: readonly NavigationPoint[],
  levelId: string | null,
  linked: ReadonlySet<string | null> = new Set(),
): NavigationPoint[] {
  const eligible = points.filter(isRouteStart)
  const local = eligible.filter((point) => point.levelId === levelId || linked.has(point.levelId))
  return local
}

export interface EchoLocationCoverage {
  current: number
  total: number
  stateCount: number
}

export function echoLocationCoverage(
  locations: readonly EchoMapLocation[],
  currentStateId: number,
  currentGravity: GravityType,
  dataset: Pick<MapDataset, 'states'>,
): Map<string, EchoLocationCoverage> {
  const totals = new Map<string, { current: number; total: number; states: Set<number> }>()
  const currentState = dataset.states.find(({ id }) => id === currentStateId)
  const gravity = hasGravityMap(currentState) ? currentGravity : null
  for (const location of locations) {
    for (const { echoId } of location.members) {
      const value = totals.get(echoId) ?? { current: 0, total: 0, states: new Set<number>() }
      value.total += 1
      value.states.add(location.stateId)
      if (location.stateId === currentStateId && matchesGravity(location.gravityType, gravity))
        value.current += 1
      totals.set(echoId, value)
    }
  }
  return new Map(
    [...totals].map(([echoId, value]) => [
      echoId,
      {
        current: value.current,
        total: value.total,
        stateCount: value.states.size,
      },
    ]),
  )
}
