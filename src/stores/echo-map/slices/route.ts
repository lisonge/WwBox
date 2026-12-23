import { tr } from '#src/i18n/index.ts'
import { wMessage } from '../../message.ts'
import { relabelRoute } from '#src/features/echo-map/route/route-labels.ts'
import { preferredRouteGroup } from '#src/features/echo-map/route/route-groups.ts'
import { planRoutes } from '#src/features/echo-map/route/plan.ts'
import { createPlanner, UnreachableFloor } from '#src/features/echo-map/route/worker-client.ts'
import { changeView, clearRoute, clearSelection, closeCompactPanel } from './transitions.ts'
import type { ExplorerSlice, RouteSlice } from './types.ts'

export const createRouteSlice: ExplorerSlice<RouteSlice> = (set, get, api) => {
  let planner: ReturnType<typeof createPlanner> | undefined

  // Keep the idle worker across successful plans. Release it on cancellation or disconnect.
  api.subscribe((s, previous) => {
    if (!planner) return
    if (!s.data || (previous.planning && !s.planning && !s.plan)) {
      planner.dispose()
      planner = undefined
    }
  })

  return {
    planning: null,
    plan: null,
    clear() {
      set(clearRoute())
    },
    async calculate() {
      const { data, echoes, planning } = get()
      if (!data || !echoes.length || planning) return
      let current
      try {
        current = planner ??= createPlanner()
        const pending = planRoutes(current, data, echoes)
        set({ ...clearSelection(), plan: null, planning: pending })
        const plan = await pending
        if (current !== planner) return
        const state = get()
        const first = preferredRouteGroup(plan.groups, state)
        const latest = state.data!
        set({
          ...changeView(state, {
            stateId: first.stateId,
            levelId: first.levelId,
            gravity: first.gravityType,
          }),
          ...closeCompactPanel(state),
          plan: latest === data ? plan : relabelRoute(latest, plan, null).plan,
          planning: null,
        })
      } catch (error) {
        if (current !== planner) return
        set({ planning: null })
        wMessage.error(tr(error instanceof UnreachableFloor ? 'echoMap.noPath' : 'echoMap.failed'))
      }
    },
  }
}
