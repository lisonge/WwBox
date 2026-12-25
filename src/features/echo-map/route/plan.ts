import type { MapDataset, RoutePlanResult } from '../domain/types.ts'
import { createRoutePlanInput } from './plan-input.ts'
import { createRouteGroupCandidates } from './route-groups.ts'
import { assignWalkColors } from './walk-colors.ts'
import { UnreachableFloor, type createPlanner } from './worker-client.ts'

export async function planRoutes(
  planner: ReturnType<typeof createPlanner>,
  data: MapDataset,
  echoes: readonly string[],
  onProgress?: (completed: number, total: number) => void,
): Promise<RoutePlanResult> {
  const active = new Set(echoes)
  const groups = createRouteGroupCandidates(data, data.echoLocations, data.navigationPoints, active)
  if (!groups.length) throw new UnreachableFloor()
  const plan: RoutePlanResult = { groups: [], totalCost: 0, totalPoints: 0 }
  onProgress?.(0, groups.length)
  for (const { locations, navigationPoints, ...meta } of groups) {
    const route = await planner.run(createRoutePlanInput(data, locations, navigationPoints, active))
    plan.groups.push({ ...meta, route })
    plan.totalCost += route.totalCost
    plan.totalPoints += route.points.length
    onProgress?.(plan.groups.length, groups.length)
  }
  assignWalkColors(plan.groups)
  return plan
}
