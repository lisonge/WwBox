import type { Explorer } from '#src/stores/echo-map/slices/types.ts'
import { visibleEchoes, visibleNavigation } from '../domain/map-controls.ts'
import { pointIndex } from '../domain/point-index.ts'
import type { PointLayerUpdate } from './point-layers.ts'

type PointState = Pick<
  Explorer,
  'data' | 'stateId' | 'gravity' | 'levelId' | 'echoes' | 'hideLocal' | 'hideOtherFloorEchoes'
>
type MapState = PointState &
  Pick<Explorer, 'floorRequest' | 'selected' | 'candidate' | 'plan' | 'planning' | 'focus'>

export function selectMapState(s: MapState) {
  return {
    data: s.data,
    stateId: s.stateId,
    gravity: s.gravity,
    levelId: s.levelId,
    floorRequest: s.floorRequest,
    echoes: s.echoes,
    hideLocal: s.hideLocal,
    hideOtherFloorEchoes: s.hideOtherFloorEchoes,
    selected: s.selected,
    candidate: s.candidate,
    plan: s.plan,
    planning: s.planning,
    focus: s.focus,
  }
}

export function pointLayerUpdate(s: PointState, prev?: PointState): PointLayerUpdate | undefined {
  const { data, levelId } = s
  if (!data) return
  const labels = data !== prev?.data || s.stateId !== prev.stateId
  const context = labels || s.gravity !== prev.gravity || levelId !== prev.levelId
  const echoes =
    context || s.echoes !== prev.echoes || s.hideOtherFloorEchoes !== prev.hideOtherFloorEchoes
  const navigation = context || s.hideLocal !== prev.hideLocal
  if (!echoes && !navigation) return

  const update: PointLayerUpdate = { levelId }
  if (labels) update.labels = pointIndex(data).labelsOn(s.stateId)
  if (navigation) update.navigation = visibleNavigation(data, s)
  if (echoes) {
    const activeIds = new Set(s.echoes)
    update.echoes = {
      locations: visibleEchoes(data, s, activeIds),
      definitions: data.echoes,
      activeIds,
    }
  }
  return update
}
