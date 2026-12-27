import { squaredDistanceToSegment } from 'ol/coordinate.js'
import { asArray } from 'ol/color.js'
import { boundingExtent, type Extent } from 'ol/extent.js'
import { getIntersectionPoint } from 'ol/geom/flat/segments.js'
import type { RoutePlanGroup, RoutePoint, RouteResult } from '../domain/types.ts'
import { walkingSegments } from './boundary-path.ts'

export const WALK_COLORS = ['#65f1c2', '#ff94ac', '#82caff', '#e0f775']
const HALF_CONTRAST_METRES = 24

export function walkElevationColors(from: RoutePoint, to: RoutePoint, color: string) {
  const start = from.coordinate.z
  const end = to.coordinate.z
  if (start === end) return null

  // Crops share one ramp, including where the next image repeats part of a leg.
  const [a, b] = from.cropHeights ?? to.cropHeights ?? [start, end]
  const low = Math.min(a, b)
  const range = Math.abs(b - a)
  const contrast = range / (range + HALF_CONTRAST_METRES)
  const rgb = asArray(color).slice(0, 3)
  function shade(z: number) {
    const t = (z - low) / range
    const channels = rgb.map((value) => {
      const dark = value * (1 - 0.74 * contrast)
      const light = value + (255 - value) * 0.93 * contrast
      return Math.round(dark + (light - dark) * t)
    })
    return `rgb(${channels.join(',')})`
  }
  return [shade(start), shade(end)] as const
}

// 30 CSS pixels at the overview resolution of 8 map units per pixel.
const NEARBY = 240

interface Walk {
  visits: RouteResult['points']
  neighbors: Map<Walk, number>
  color?: number
}
type Line = [RoutePoint['mapCoordinate'], RoutePoint['mapCoordinate']]

function distanceSquared(a: Line, b: Line) {
  if (getIntersectionPoint(a, b)) return 0
  return Math.min(
    squaredDistanceToSegment(a[0], b),
    squaredDistanceToSegment(a[1], b),
    squaredDistanceToSegment(b[0], a),
    squaredDistanceToSegment(b[1], a),
  )
}

// Assign once on the complete plan, before filtering floors or splitting export cards.
export function assignWalkColors(groups: RoutePlanGroup[]) {
  const walks: Walk[] = []
  const segments: { walk: Walk; scene: string; line: Line; bounds: Extent }[] = []
  for (const { stateId, gravityType, route } of groups) {
    const scene = `${stateId}:${gravityType}`
    let walk: Walk | undefined
    for (const [index, visit] of route.points.entries()) {
      if (!walk || visit.teleportFrom) {
        walk = { visits: [], neighbors: new Map() }
        walks.push(walk)
      }
      walk.visits.push(visit)
      const from = visit.teleportFrom ?? route.points[index - 1]
      if (!from) continue
      for (const [start, end] of walkingSegments(from, visit, !!visit.teleportFrom)) {
        const line: Line = [start.mapCoordinate, end.mapCoordinate]
        segments.push({ walk, scene, line, bounds: boundingExtent(line) })
      }
    }
  }

  segments.sort((a, b) => a.bounds[0] - b.bounds[0])
  for (const [i, a] of segments.entries()) {
    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j]
      if (b.bounds[0] > a.bounds[2] + NEARBY) break
      if (a.scene !== b.scene || a.walk === b.walk) continue
      if (b.bounds[1] > a.bounds[3] + NEARBY || a.bounds[1] > b.bounds[3] + NEARBY) continue
      const distance = distanceSquared(a.line, b.line)
      if (distance >= (a.walk.neighbors.get(b.walk) ?? NEARBY ** 2)) continue
      a.walk.neighbors.set(b.walk, distance)
      b.walk.neighbors.set(a.walk, distance)
    }
  }

  // Color the busiest walks first. When all colors are taken, reuse the most distant one.
  for (const walk of walks.sort((a, b) => b.neighbors.size - a.neighbors.size)) {
    const nearest = WALK_COLORS.map(() => Infinity)
    for (const [neighbor, distance] of walk.neighbors) {
      if (neighbor.color !== undefined)
        nearest[neighbor.color] = Math.min(nearest[neighbor.color], distance)
    }
    walk.color = nearest.indexOf(Math.max(...nearest))
    for (const visit of walk.visits) visit.walkColor = WALK_COLORS[walk.color]
  }
}
