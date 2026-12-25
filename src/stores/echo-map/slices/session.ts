import { usePreferencesStore } from '../../preferences.ts'
import { localizeMap } from '#src/features/echo-map/domain/game-text.ts'
import { tr } from '#src/i18n/index.ts'
import { wMessage } from '../../message.ts'
import { isDesktop } from '#src/lib/environment.ts'
import { readShare, sharePath, webMapUrl } from '#src/features/echo-map/share/index.ts'
import { loadMapDataset } from '#src/features/echo-map/data/load.ts'
import { relabelRoute } from '#src/features/echo-map/route/route-labels.ts'
import {
  initialSession,
  parseSession,
  serializeSession,
  sessionKey,
  type Session,
} from '#src/features/echo-map/domain/session.ts'
import type { MapDataset } from '#src/features/echo-map/domain/types.ts'
import { clearSelection } from './transitions.ts'
import type { ExplorerSlice, SessionSlice } from './types.ts'

export const isCompactMap = () => window.innerWidth <= 900
const sessionKeys = Object.keys(initialSession) as (keyof Session)[]

function layout(s: Session, compact: boolean) {
  return {
    compact,
    panel: compact ? s.sheetOpen : !s.collapsed,
  }
}

function assemble(source: MapDataset) {
  return localizeMap(source, usePreferencesStore.getState().language)
}
async function load() {
  return assemble(await loadMapDataset())
}

export const createSessionSlice: ExplorerSlice<SessionSlice> = (set, get, api) => {
  let loading: Promise<MapDataset> | undefined
  let connection: AbortController | undefined
  let incoming: Parameters<SessionSlice['connect']>[0]

  return {
    data: null,
    failed: false,
    panel: true,
    compact: false,
    sharedMapUrl: null,
    resize(compact) {
      if (compact !== get().compact) set(layout(get(), compact))
    },
    connect(source) {
      const handle = (connection = new AbortController())
      incoming = source
      const unsubscribe = usePreferencesStore.subscribe(({ language }, previous) => {
        const { data, plan, leg } = get()
        if (!data || language === previous.language) return
        const next = assemble(data)
        set({ data: next, ...relabelRoute(next, plan, leg) })
      })
      const stopPersist = api.subscribe((s, previous) => {
        if (s.data && (!previous.data || sessionKeys.some((key) => s[key] !== previous[key]))) {
          localStorage.setItem(sessionKey, serializeSession(s))
        }
      })
      void get().reload()
      return () => {
        unsubscribe()
        stopPersist()
        handle.abort()
        set(api.getInitialState())
      }
    },
    async reload() {
      const active = connection
      set({ failed: false })
      try {
        const data = await (loading ??= load().finally(() => {
          loading = undefined
        }))
        if (active?.signal.aborted) return
        const { search, version, payload } = incoming
        const local = parseSession(localStorage.getItem(sessionKey) ?? '', data)
        let saved = local
        let route = false
        if (version && payload) {
          const result = readShare(version, payload, data)
          if (result.error) {
            wMessage.error(tr(result.error))
          } else {
            saved = {
              ...result.saved,
              scale: local.scale,
              floorList: local.floorList,
              collapsed: local.collapsed,
              sheetOpen: local.sheetOpen,
            }
            route = result.route
          }
        } else if (new URLSearchParams(search).has('share')) {
          saved = parseSession(search, data)
        }
        set({ ...saved, data, ...layout(saved, isCompactMap()) })
        if (route) void get().calculate()
      } catch {
        if (!active?.signal.aborted) set({ failed: true })
      }
    },
    session(patch) {
      const dismiss =
        patch.hideLocal !== undefined ||
        patch.hideOtherFloorEchoes !== undefined ||
        patch.scale !== undefined
      set(dismiss ? { ...patch, ...clearSelection() } : patch)
    },
    setPanelOpen(panel) {
      set({ panel, ...(get().compact ? { sheetOpen: panel } : { collapsed: !panel }) })
    },
    share() {
      const state = get()
      const url = new URL(sharePath(state, !!state.plan), isDesktop ? webMapUrl : location.origin)
      set({ sharedMapUrl: url.href })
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
