import { usePreferencesStore } from '../../preferences.ts'
import { localizeMap, localizeTiles } from '#src/features/echo-map/domain/game-text.ts'
import { tr } from '#src/i18n/index.ts'
import { wMessage } from '../../message.ts'
import { shareOrigin } from '#src/lib/environment.ts'
import { readShare, mapSharePath } from '#src/features/echo-map/share/index.ts'
import { loadMapDataset, mapBase } from '#src/features/echo-map/data/load.ts'
import { relabelRoute } from '#src/features/echo-map/route/route-labels.ts'
import { selectSession, type Session } from '#src/features/echo-map/domain/session.ts'
import type { MapDataset } from '#src/features/echo-map/domain/types.ts'
import { clearSelection } from './transitions.ts'
import type { ExplorerSlice, SessionSlice } from './types.ts'

export const isCompactMap = () => window.innerWidth <= 900

function layout(s: Session, compact: boolean) {
  return {
    compact,
    panel: compact ? s.sheetOpen : !s.collapsed,
  }
}

export const createSessionSlice: ExplorerSlice<SessionSlice> = (set, get, api) => {
  let localized: MapDataset | undefined
  let connection: AbortController | undefined

  return {
    base: null,
    data: null,
    failed: false,
    panel: true,
    compact: false,
    sharedMapUrl: null,
    resize(compact) {
      if (compact !== get().compact) set(layout(get(), compact))
    },
    connect(token) {
      const handle = (connection = new AbortController())
      const local = selectSession(get())
      let saved = local
      let plan = get().plan
      if (token) {
        const result = readShare(token, mapBase)
        if (result.error) wMessage.error(tr(result.error))
        else {
          saved = {
            ...result.saved,
            routeEnabled: result.route,
            panelWidth: local.panelWidth,
            scale: local.scale,
            floorList: local.floorList,
            collapsed: local.collapsed,
            sheetOpen: local.sheetOpen,
          }
          plan = null
        }
      }
      const unsubscribe = usePreferencesStore.subscribe(({ language }, previous) => {
        const { data, plan, leg } = get()
        if (language === previous.language) return
        const base = { ...mapBase, source: localizeTiles(mapBase, language) }
        if (!data) return set({ base })
        localized = localizeMap(data, language)
        set({ base, data: localized, ...relabelRoute(localized, plan, leg) })
      })
      const base = {
        ...mapBase,
        source: localizeTiles(mapBase, usePreferencesStore.getState().language),
      }
      set({ ...saved, plan, base, ...layout(saved, isCompactMap()) })
      void get().reload()
      return () => {
        unsubscribe()
        handle.abort()
        set({ ...api.getInitialState(), ...selectSession(get()), plan: get().plan })
      }
    },
    async reload() {
      const active = connection
      set({ failed: false })
      try {
        const source = await loadMapDataset()
        if (active?.signal.aborted) return
        localized = localizeMap(localized ?? source, usePreferencesStore.getState().language)
        // The viewport and panel may have changed while the point layers were loading.
        const { plan, routeEnabled } = get()
        set({ data: localized, ...relabelRoute(localized, plan, null) })
        if (routeEnabled && !plan) void get().calculate()
      } catch {
        if (!active?.signal.aborted) set({ failed: true })
      }
    },
    session(patch) {
      const dismiss =
        patch.hideLocal !== undefined ||
        patch.hideOtherFloorEchoes !== undefined ||
        patch.scale !== undefined
      if (patch.sonatas) patch = { ...patch, listScrollTop: 0 }
      set(dismiss ? { ...patch, ...clearSelection() } : patch)
    },
    setPanelOpen(panel) {
      set({ panel, ...(get().compact ? { sheetOpen: panel } : { collapsed: !panel }) })
    },
    share() {
      const state = get()
      set({ sharedMapUrl: shareOrigin + mapSharePath(state, !!state.plan) })
    },
    closeShare() {
      set({ sharedMapUrl: null })
    },
    async copyMapLink(url) {
      try {
        await navigator.clipboard.writeText(url)
        wMessage.success(tr('echoMap.copied'))
      } catch {
        wMessage.error(tr('echoMap.failed'))
      }
    },
  }
}
