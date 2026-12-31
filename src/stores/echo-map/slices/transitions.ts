import type { MapScope } from '#src/features/echo-map/domain/session.ts'
import type { SessionSlice } from './types.ts'

export function clearSelection() {
  return { selected: [], leg: null, candidate: null }
}

export function clearRoute() {
  return { ...clearSelection(), plan: null, planning: null, routeEnabled: false }
}

export function changeView(current: MapScope, scope: MapScope) {
  return {
    ...scope,
    ...(current.stateId !== scope.stateId ? { viewport: null } : {}),
    ...clearSelection(),
    focus: null,
    floorRequest: null,
  }
}

export function closeCompactPanel({ compact }: SessionSlice) {
  return compact ? { panel: false, sheetOpen: false } : {}
}
