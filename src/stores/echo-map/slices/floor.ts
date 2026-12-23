import type { ExplorerSlice, FloorSlice } from './types.ts'

export const createFloorSlice: ExplorerSlice<FloorSlice> = (set, get) => ({
  floorRequest: null,
  requestFloor(id) {
    const s = get()
    if (id === null || (id === s.levelId && s.floorRequest?.status !== 'error')) {
      s.view({ stateId: s.stateId, gravity: s.gravity, levelId: id })
      return
    }
    if (s.floorRequest?.status === 'loading' && s.floorRequest.id === id) return
    set({ floorRequest: { id, status: 'loading' } })
  },
  finishFloor(request, success) {
    const s = get()
    if (s.floorRequest !== request) return
    if (success) s.view({ stateId: s.stateId, gravity: s.gravity, levelId: request.id })
    else set({ floorRequest: { id: request.id, status: 'error' } })
  },
  floorFailed(id) {
    const s = get()
    if (s.levelId === id && !s.floorRequest) set({ floorRequest: { id, status: 'error' } })
  },
})
