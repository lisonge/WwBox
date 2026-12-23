import { tr } from '#src/i18n/index.ts'
import { hasGravityMap } from '../domain/gravity.ts'
import { mapStateName } from '../domain/map-controls.ts'
import type { MapDataset, GravityType, RoutePlanResult, RouteResult } from '../domain/types.ts'
import type { RouteLegDetails } from './route-legs.ts'
import { boundaryName } from './boundary-path.ts'

export function groupLabel(
  dataset: MapDataset,
  stateId: number,
  levelId: string | null,
  gravityType: GravityType,
): { label: string; mapName: string } {
  const state = dataset.states.find(({ id }) => id === stateId)
  const mapName = mapStateName(dataset, stateId)
  const floor = state?.layeredMaps.flatMap(({ floors }) => floors).find(({ id }) => id === levelId)
  const parts = [mapName]
  if (floor) parts.push(floor.name)
  if (hasGravityMap(state)) parts.push(tr(gravityType === 2 ? 'echoMap.reverse' : 'echoMap.normal'))
  return { label: parts.join(' · '), mapName }
}

// The worker returns the original visit order and costs. Names can change while it runs.
export function relabelRoute(
  data: MapDataset,
  plan: RoutePlanResult | null,
  leg: RouteLegDetails | null,
) {
  if (!plan && !leg) return { plan, leg }
  const echoes = new Map(data.echoes.map((e) => [e.id, e.name]))
  const connectors = new Map(data.connectors.map((c) => [c.id, c]))
  const starts = new Map(data.navigationPoints.map((p) => [p.id, p.typeName]))
  for (const target of data.echoLocations) if (target.markId) starts.set(target.id, target.typeName)
  function visit(p: RouteResult['points'][number]): RouteResult['points'][number] {
    if (p.endpoint?.kind === 'boundary') return { ...p, name: boundaryName(p.endpoint.index) }
    if (p.endpoint?.kind === 'connector')
      return { ...p, name: connectors.get(p.endpoint.id)?.name ?? p.name }
    const members = p.members?.map((m) => ({ ...m, name: echoes.get(m.echoId) ?? m.name }))
    const name =
      starts.get(p.id) ??
      members?.map((m) => m.name + ' ×' + m.count).join(' · ') ??
      (p.echoId ? echoes.get(p.echoId) : undefined) ??
      p.name
    return {
      ...p,
      name,
      ...(p.connector ? { connector: connectors.get(p.connector.id) ?? p.connector } : {}),
      ...(members ? { members } : {}),
      ...(p.teleportFrom ? { teleportFrom: visit(p.teleportFrom) } : {}),
    }
  }
  return {
    plan: plan && {
      ...plan,
      groups: plan.groups.map((g) => ({
        ...g,
        ...groupLabel(data, g.stateId, g.levelId, g.gravityType),
        route: { ...g.route, points: g.route.points.map(visit) },
      })),
    },
    leg: leg && {
      ...leg,
      from: visit(leg.from),
      to: visit(leg.to),
      previous: leg.previous && visit(leg.previous),
    },
  }
}
