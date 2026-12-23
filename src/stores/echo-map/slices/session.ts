import { usePreferencesStore } from '../../preferences.ts'
import { localizeMap } from '#src/features/echo-map/domain/game-text.ts'
import { tr } from '#src/i18n/index.ts'
import { wMessage } from '../../message.ts'
import { isDesktop } from '#src/lib/environment.ts'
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
  let incoming = ''

  return {
    data: null,
    failed: false,
    panel: true,
    compact: false,
    resize(compact) {
      if (compact !== get().compact) set(layout(get(), compact))
    },
    connect(search) {
      const handle = (connection = new AbortController())
      const p = new URLSearchParams(search)
      incoming = p.has('share') ? search : (localStorage.getItem(sessionKey) ?? '')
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
        const saved = parseSession(incoming, data)
        set({ ...saved, data, ...layout(saved, isCompactMap()) })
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
    async share() {
      try {
        const url = new URL('/echo-map', isDesktop ? 'https://ww.songe.li' : location.origin)
        url.search = serializeSession(get())
        url.searchParams.set('share', '1')
        await navigator.clipboard.writeText(url.href)
        wMessage.success(tr('echoMap.copied'))
      } catch {
        wMessage.error(tr('echoMap.failed'))
      }
    },
  }
}
