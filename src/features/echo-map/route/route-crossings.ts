import type { RouteLegDetails } from './route-legs.ts'

type XY = [number, number]
type Crossing = { coordinate: XY; over: boolean }

// Index the actual walking pieces once per route, after splitting wraps and
// passages. A shared endpoint or a teleport link is not a crossing.
export function routeCrossings(legs: readonly RouteLegDetails[]) {
  const result = new Map<RouteLegDetails, Crossing[]>()
  const segments = legs
    .map((leg) => {
      const [x, y] = leg.from.mapCoordinate
      const [endX, endY] = leg.to.mapCoordinate
      return {
        leg,
        x,
        y,
        dx: endX - x,
        dy: endY - y,
        left: Math.min(x, endX),
        right: Math.max(x, endX),
      }
    })
    .sort((a, b) => a.left - b.left)
  function add(leg: RouteLegDetails, coordinate: XY, over: boolean) {
    const list = result.get(leg) ?? []
    list.push({ coordinate, over })
    result.set(leg, list)
  }
  function height({ from, to }: RouteLegDetails, t: number) {
    return from.coordinate.z + t * (to.coordinate.z - from.coordinate.z)
  }
  for (const [i, a] of segments.entries()) {
    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j]
      if (b.left > a.right) break
      if (a.leg.from.levelId !== b.leg.from.levelId || a.leg.from.stateId !== b.leg.from.stateId)
        continue
      const det = a.dx * b.dy - a.dy * b.dx
      if (det === 0) continue
      const x = b.x - a.x,
        y = b.y - a.y
      const t = (x * b.dy - y * b.dx) / det
      const u = (x * a.dy - y * a.dx) / det
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue
      const coordinate: XY = [a.x + t * a.dx, a.y + t * a.dy]
      const over = height(a.leg, t) >= height(b.leg, u)
      add(a.leg, coordinate, over)
      add(b.leg, coordinate, !over)
    }
  }
  return result
}
