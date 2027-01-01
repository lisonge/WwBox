import { captureAvailable } from '#src/lib/environment.ts'
import { create } from 'zustand'
import {
  host,
  subscribe,
  subscribeZoom,
  getInitialDesktopSettings,
  type DesktopState,
} from '#src/platform/bridge.ts'
import { tr } from '#src/i18n/index.ts'
import type { GameChannel, GameInstall } from '#src/platform/generated/bindings.ts'
import { desktopBootstrap } from '#src/lib/bootstrap.ts'
import { wMessage } from './message.ts'

interface DesktopStore {
  zoom: number
  adjustZoom(direction: 'in' | 'out' | 'reset'): Promise<void>
  gamePath: string
  savedGamePath: string
  saveGameSettings(install?: GameInstall): Promise<boolean>
  state: DesktopState
  loaded: boolean
  pending: boolean
  connect(): () => void
  acceptState(state: DesktopState): void
  channel: GameChannel
  refreshChannel(): Promise<void>
  installs: GameInstall[]
  selectedInstall: GameInstall | null
  selectInstall(install: GameInstall): void
  cancelInstall(): void
  confirmInstall(): Promise<void>
  setGamePath(path: string): void
  detectPath(mode?: 'auto' | 'manual'): Promise<void>
  choosePath(): Promise<void>
  act(action: () => Promise<unknown>): Promise<void>
}
function hasPathDraft(state: DesktopStore) {
  return state.gamePath !== state.savedGamePath
}

export function gamePathKey(path: string) {
  return path.replaceAll('\\', '/').toLowerCase()
}

let gameSaveTimer: ReturnType<typeof setTimeout> | undefined
let gameWrites = Promise.resolve(false)

export const useDesktopStore = create<DesktopStore>((set, get) => ({
  zoom: 100,
  async adjustZoom(direction) {
    try {
      set({ zoom: await host.zoomAdjust({ direction }) })
    } catch (error) {
      wMessage.error(String(error))
    }
  },
  gamePath: desktopBootstrap?.gamePath ?? '',
  savedGamePath: desktopBootstrap?.gamePath ?? '',
  saveGameSettings(install) {
    clearTimeout(gameSaveTimer)
    gameWrites = gameWrites.then(async () => {
      const { gamePath: inputPath, savedGamePath } = get()
      const path = install?.path ?? inputPath
      if (path === savedGamePath) {
        if (install) set({ gamePath: path, channel: install.channel })
        return true
      }
      if (get().state.busy) return false
      const gamePath = path.trim().replace(/^"(.+)"$/, '$1')
      if (gamePath && !/\.exe$/i.test(gamePath)) {
        wMessage.error(tr('settings.invalidPath'))
        return false
      }
      try {
        const saved = await host.settingsSave({ gamePath })
        set((state) => ({
          savedGamePath: saved.gamePath,
          channel: install?.channel ?? 'unknown',
          gamePath: state.gamePath === inputPath ? saved.gamePath : state.gamePath,
        }))
        if (!install) await get().refreshChannel()
        return true
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : String(error))
        return false
      }
    })
    return gameWrites
  },
  state: { busy: false },
  loaded: false,
  pending: false,
  acceptState(state) {
    set({ state: structuredClone(state) })
  },
  connect() {
    let active = true
    let receivedZoom = false
    const unsubscribeZoom = subscribeZoom((zoom) => {
      receivedZoom = true
      set({ zoom })
    })
    if (captureAvailable)
      void host
        .zoomGet()
        .then((zoom) => {
          if (active && !receivedZoom && zoom > 0) set({ zoom })
        })
        .catch((error) => {
          if (active) wMessage.error(String(error))
        })
    let receivedState = false
    const unsubscribe = subscribe((state) => {
      receivedState = true
      get().acceptState(state)
    })
    void Promise.all([getInitialDesktopSettings(), host.stateGet()])
      .then(([settings, state]) => {
        if (!active) return
        if (!get().loaded)
          set({
            savedGamePath: settings.gamePath,
            gamePath: settings.gamePath,
            loaded: true,
          })
        if (!receivedState) get().acceptState(state)
        void get().refreshChannel()
      })
      .catch((error) => {
        if (active) wMessage.error(String(error))
      })
    return () => {
      active = false
      unsubscribe()
      unsubscribeZoom()
    }
  },
  async act(action) {
    if (get().pending) return
    set({ pending: true })
    try {
      await action()
    } catch (error) {
      wMessage.error(error instanceof Error ? error.message : String(error))
    } finally {
      set({ pending: false })
    }
  },
  channel: 'unknown',
  async refreshChannel() {
    const { savedGamePath: gamePath } = get()
    if (!gamePath) return
    const channel = await host.gameChannel({ gamePath }).catch(() => 'unknown' as const)
    if (get().savedGamePath === gamePath) set({ channel })
  },
  installs: [],
  selectedInstall: null,
  selectInstall: (selectedInstall) => set({ selectedInstall }),
  cancelInstall: () => set({ installs: [], selectedInstall: null }),
  confirmInstall: () =>
    get().act(async () => {
      const install = get().selectedInstall
      if (!install) return
      if (await get().saveGameSettings(install)) get().cancelInstall()
    }),
  setGamePath: (path) => {
    if (get().gamePath === path) return
    set({ gamePath: path })
    clearTimeout(gameSaveTimer)
    gameSaveTimer = setTimeout(() => void get().saveGameSettings(), 500)
  },
  detectPath: (mode = 'manual') =>
    get().act(async () => {
      if (mode === 'auto' && (hasPathDraft(get()) || get().state.busy)) return
      const byPath = new Map<string, GameInstall>()
      for (const install of await host.gameDetectAll()) {
        const key = gamePathKey(install.path)
        if (!byPath.has(key)) byPath.set(key, install)
      }
      const current = byPath.get(gamePathKey(get().savedGamePath))
      if (current) {
        set({ channel: current.channel })
        if (mode === 'auto') return
      }
      const installs = [...byPath.values()]
      if (!installs.length) {
        if (mode === 'auto') return
        throw new Error(tr('desktop.notFound'))
      }
      if (installs.length > 1) {
        set({ installs, selectedInstall: current ?? null })
        return
      }
      await get().saveGameSettings(installs[0])
    }),
  choosePath: () =>
    get().act(async () => {
      const path = await host.gameChoose()
      if (path) {
        get().setGamePath(path)
        await get().saveGameSettings()
      }
    }),
}))
