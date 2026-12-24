import { tr } from '#src/i18n/index.ts'
import { wMessage } from '../../message.ts'
import { routeLegDebugData } from '#src/features/echo-map/route/route-legs.ts'
import { regionDestination } from '#src/features/echo-map/domain/map-controls.ts'
import { changeView, clearSelection, closeCompactPanel } from './transitions.ts'
import type { ExplorerSlice, NavigationSlice } from './types.ts'

export const createNavigationSlice: ExplorerSlice<NavigationSlice> = (set, get) => ({
  ...clearSelection(),
  focus: null,
  view(scope) {
    set(changeView(get(), scope))
  },
  navigate(id) {
    const s = get()
    const target = regionDestination(s.data!, id, s)
    if (!target) return
    const { focus, ...scope } = target
    set({ ...changeView(s, scope), ...closeCompactPanel(s), focus })
  },
  navigateEchoRegion({ stateId, extent }) {
    const s = get()
    const [left, bottom, right, top] = extent
    set({
      ...changeView(s, { stateId, gravity: 1, levelId: null }),
      ...closeCompactPanel(s),
      focus: { center: [(left + right) / 2, (bottom + top) / 2] },
    })
  },
  choose: (candidate) => set({ candidate }),
  async copyLeg() {
    const { leg } = get()
    if (!leg) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(routeLegDebugData(leg), null, 2))
      wMessage.success(tr('echoMap.legCopied'))
    } catch {
      wMessage.error(tr('echoMap.failed'))
    }
  },
  select(selected, leg = null) {
    set({ selected, leg, candidate: null })
  },
  locate(center) {
    set({ ...clearSelection(), ...closeCompactPanel(get()), focus: { center, resolution: 0.65 } })
  },
})
