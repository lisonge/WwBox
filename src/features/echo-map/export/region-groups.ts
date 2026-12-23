import { pointRegionResolver } from '../domain/point-region.ts'
import type { MapDataset, RoutePlanGroup, RoutePlanResult, RouteResult } from '../domain/types.ts'

type RegionDataset = Pick<MapDataset, 'mapNavigation' | 'regionLabels'>

export function createRegionalExportPlan(
  routeSource: RoutePlanResult,
  dataset: RegionDataset,
): RoutePlanResult {
  const resolveRegion = pointRegionResolver(dataset)
  const areas = new Map<
    string,
    {
      label: string
      groups: Map<string, { source: RoutePlanGroup; points: RouteResult['points'] }>
    }
  >()
  for (const group of routeSource.groups) {
    for (const point of group.route.points) {
      const section = resolveRegion(point.stateId, point.mapCoordinate)
      const areaId = section?.id ?? `context:${group.id}`
      const area = areas.get(areaId) ?? { label: section?.label ?? group.label, groups: new Map() }
      const bucket = area.groups.get(group.id) ?? { source: group, points: [] }
      bucket.points.push(point)
      area.groups.set(group.id, bucket)
      areas.set(areaId, area)
    }
  }
  const groups = [...areas.entries()].flatMap(([areaId, area]) =>
    [...area.groups].map(([contextId, bucket]) => ({
      ...bucket.source,
      id: `export:${areaId}:${contextId}`,
      exportAreaId: areaId,
      label: area.label,
      route: { ...bucket.source.route, points: bucket.points },
    })),
  )
  return {
    groups,
    totalCost: routeSource.totalCost,
    totalPoints: groups.reduce((sum, group) => sum + group.route.points.length, 0),
  }
}
