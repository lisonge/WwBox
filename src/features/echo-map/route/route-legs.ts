import type { RoutePoint, RouteResult } from '../domain/types.ts'
import { walkingDistance, walkingSegments } from './boundary-path.ts'

type RouteVisit = RouteResult['points'][number]

export interface RouteLegDetails {
  debugId: string
  type: 'walk' | 'teleport' | 'boundary'
  pointIndex: number
  pointCount: number
  routeAlgorithm: RouteResult['algorithm']
  routeTotalCost: number
  from: RoutePoint
  to: RouteVisit
  previous: RouteVisit | null
  distance: number
  previousDistance: number | null
}

export function buildRouteLegs(routes: readonly RouteResult[]) {
  const legs: RouteLegDetails[] = []
  const boundaryLegs: RouteLegDetails[] = []
  const teleportArrivals: RoutePoint[] = []
  const arrivalIds = new Set<string>()
  const coordinates: [number, number][] = []
  for (const route of routes) {
    for (const [index, point] of route.points.entries()) {
      const previous = route.points[index - 1] ?? null
      const from = point.teleportFrom ?? previous
      const walking = from ? walkingSegments(from, point, Boolean(point.teleportFrom)) : []
      const meta = {
        pointIndex: index,
        pointCount: route.points.length,
        routeAlgorithm: route.algorithm,
        routeTotalCost: route.totalCost,
        previous,
      }
      const type = point.teleportFrom ? 'teleport' : 'walk'
      for (const [step, [start, end]] of walking.entries()) {
        legs.push({
          ...meta,
          debugId: `route-leg:${type}:${start.id}->${end.id}`,
          type,
          from: start,
          to: end,
          distance: walkingDistance(start, end),
          previousDistance:
            point.teleportFrom && previous ? walkingDistance(previous, point) : null,
        })
        // A floor connector or a wrapping map splits the walk into independent lines.
        if (step > 0) {
          const exit = walking[step - 1][1]
          boundaryLegs.push({
            ...meta,
            debugId: `route-leg:boundary:${exit.id}->${start.id}`,
            type: 'boundary',
            from: exit,
            to: start,
            distance: 0,
            previousDistance: null,
          })
        }
        if (walking.length > 1) {
          for (const node of [start, end]) {
            if (node.endpoint) {
              arrivalIds.add(node.id)
              teleportArrivals.push({ ...node, name: `${index + 1} · ${node.name}` })
              coordinates.push(node.mapCoordinate)
            }
          }
        }
      }
      for (const candidate of [point, point.teleportFrom]) {
        if (!candidate) continue
        coordinates.push(candidate.mapCoordinate)
        if (
          (candidate.isTeleportArrival || candidate.endpoint?.kind === 'boundary') &&
          !arrivalIds.has(candidate.id)
        ) {
          arrivalIds.add(candidate.id)
          teleportArrivals.push(candidate)
        }
      }
    }
  }
  return { legs, boundaryLegs, teleportArrivals, coordinates }
}

function squaredSegmentDistance(coordinate: number[], from: RoutePoint, to: RoutePoint): number {
  const [x = 0, y = 0] = coordinate
  const [fromX, fromY] = from.mapCoordinate
  const [toX, toY] = to.mapCoordinate
  const dx = toX - fromX
  const dy = toY - fromY
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return (x - fromX) ** 2 + (y - fromY) ** 2
  const progress = Math.max(0, Math.min(1, ((x - fromX) * dx + (y - fromY) * dy) / lengthSquared))
  const nearestX = fromX + progress * dx
  const nearestY = fromY + progress * dy
  return (x - nearestX) ** 2 + (y - nearestY) ** 2
}

export function hitTestRoute(
  { legs, boundaryLegs }: ReturnType<typeof buildRouteLegs>,
  coordinate: number[],
  resolution: number,
  hitTolerance = 8,
): RouteLegDetails | null {
  if (!Number.isFinite(resolution) || resolution <= 0) return null
  const maximumSquaredDistance = (resolution * hitTolerance) ** 2
  let nearestSquaredDistance = maximumSquaredDistance
  let nearest: RouteLegDetails | null = null
  for (const leg of [...boundaryLegs, ...legs]) {
    const distance = squaredSegmentDistance(coordinate, leg.from, leg.to)
    if (distance <= nearestSquaredDistance) {
      nearestSquaredDistance = distance
      nearest = leg
    }
  }
  return nearest
}

function debugPoint(point: RoutePoint | null) {
  return point
    ? {
        id: point.id,
        name: point.name,
        echoId: point.echoId,
        stateId: point.stateId,
        levelId: point.levelId,
        xyz: point.coordinate,
        mapCoordinate: point.mapCoordinate,
        isTeleportArrival: point.isTeleportArrival ?? false,
        members: point.members ?? [],
      }
    : null
}

export function routeLegDebugData(details: RouteLegDetails) {
  return {
    version: 1,
    debugId: details.debugId,
    route: {
      algorithm: details.routeAlgorithm,
      totalCost: details.routeTotalCost,
      pointCount: details.pointCount,
    },
    leg: {
      type: details.type,
      fromRouteIndex: details.type === 'walk' ? details.pointIndex - 1 : null,
      toRouteIndex: details.pointIndex,
      xyzDistance: details.distance,
      previousTargetXyzDistance: details.previousDistance,
    },
    from: debugPoint(details.from),
    to: debugPoint(details.to),
    previousTarget: debugPoint(details.previous),
  }
}
