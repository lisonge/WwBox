import type { RoutePlanInput } from './plan-input.ts'
import type { RouteResult } from '../domain/types.ts'

export class UnreachableFloor extends Error {}
export function packRoute({ points, startPoints, connectors }: RoutePlanInput) {
  const all = [...points, ...startPoints]
  if (!points.length || all.some((p) => p.stateId !== points[0].stateId))
    throw new UnreachableFloor()
  const mixed = all.some((p) => p.levelId !== points[0].levelId)
  const data = new Float64Array(
    3 + 3 * all.length + (mixed ? all.length + 9 * connectors.length : 0),
  )
  data.set([points.length, startPoints.length, points[0].stateId])
  let offset = 3
  for (const {
    coordinate: { x, y, z },
  } of all) {
    data[offset++] = x
    data[offset++] = y
    data[offset++] = z
  }
  if (mixed) {
    const levels = new Map<string | null, number>([[null, 0]])
    function index(id: string | null) {
      if (!levels.has(id)) levels.set(id, levels.size)
      return levels.get(id)!
    }
    for (const p of all) data[offset++] = index(p.levelId)
    for (const c of connectors) {
      data.set(
        [
          index(c.fromLevelId),
          index(c.toLevelId),
          c.from.x,
          c.from.y,
          c.from.z,
          c.to.x,
          c.to.y,
          c.to.z,
          c.traversalCost,
        ],
        offset,
      )
      offset += 9
    }
  }
  return data
}

export function unpackRoute(
  { points, startPoints, connectors }: RoutePlanInput,
  data: Float64Array,
): RouteResult {
  if (!Number.isFinite(data[0])) throw new UnreachableFloor()
  const visits: RouteResult['points'] = points.map((_, i) => {
    const point = points[data[1 + 2 * i]],
      teleportFrom = startPoints[data[2 + 2 * i]]
    const connector = connectors[data[1 + 2 * points.length + i]]
    return {
      ...point,
      ...(teleportFrom ? { teleportFrom } : {}),
      ...(connector ? { connector } : {}),
    }
  })
  return {
    points: visits,
    totalCost: data[0],
    algorithm: points.length <= 15 ? 'exact' : 'nearest-neighbor-2opt',
    startPointId: visits[0].teleportFrom?.id ?? null,
  }
}

// One worker for all successive scenes. Terminating it also cancels a running WASM call.
export function createPlanner() {
  const worker = new Worker(new URL('./route.worker.ts', import.meta.url), { type: 'module' })
  let pending: ((reason: Error) => void) | undefined
  return {
    run(input: RoutePlanInput) {
      const data = packRoute(input)
      return new Promise<RouteResult>((resolve, reject) => {
        pending = reject
        worker.onerror = () => reject(new Error('Route worker failed'))
        worker.onmessage = ({ data }: MessageEvent<Float64Array | null>) => {
          pending = undefined
          if (!data) return reject(new Error('Route computation failed'))
          try {
            resolve(unpackRoute(input, data))
          } catch (e) {
            reject(e)
          }
        }
        worker.postMessage(data, [data.buffer])
      })
    },
    dispose() {
      worker.terminate()
      pending?.(new DOMException('Cancelled', 'AbortError'))
    },
  }
}
