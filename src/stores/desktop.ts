import { captureAvailable } from '#src/lib/environment.ts'
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import {
  host,
  subscribe,
  subscribeZoom,
  getInitialDesktopSettings,
  type SdkStatus,
  type CollectionNotice,
  type GameSettingsRequest,
  type ResourceTier,
  type DesktopState,
} from '#src/platform/bridge.ts'
import { tr } from '#src/i18n/index.ts'
import { formatCapturePrograms } from '#src/lib/capture-programs.ts'
import type { CaptureProgram, GameChannel } from '#src/platform/generated/bindings.ts'
import { desktopBootstrap } from '#src/lib/bootstrap.ts'
import { wMessage } from './message.ts'
import { wDialog } from './dialog.ts'
import { useCaptureStore } from './achievements/capture.ts'

interface DesktopStore {
  sdk: SdkStatus | null
  sdkHasFiles: boolean
  sdkChecked: boolean
  sdkChecking: boolean
  sdkCheckFailed: boolean
  sdkCheckError: string
  sdkPreparing: boolean
  sdkDeleting: boolean
  deleteSdk(): Promise<void>
  sdkResume: boolean
  refreshSdk(mode?: 'cached' | 'refresh' | 'verify'): Promise<void>
  prepareSdk(startAfter?: boolean): Promise<void>
  zoom: number
  adjustZoom(direction: 'in' | 'out' | 'reset'): Promise<void>
  settings: GameSettingsRequest
  savedGamePath: string
  savedQuality: ResourceTier | 'auto'
  saveGameSettings(): Promise<boolean>
  state: DesktopState
  launchStartedAt: number | null
  loaded: boolean
  pending: boolean
  notice: CollectionNotice | null
  connect(): () => void
  acceptState(state: DesktopState): void
  dismissNotice(): void
  exportLogs(): Promise<void>
  detectedQuality: ResourceTier | null | undefined
  channel: GameChannel | null
  localTiers: ResourceTier[]
  refreshQuality(checkRunning?: boolean): Promise<CaptureProgram[]>
  setQuality(value: ResourceTier | 'auto'): Promise<void>
  setGamePath(path: string): void
  detectPath(mode?: 'auto' | 'manual'): Promise<void>
  choosePath(): Promise<void>
  startExport(sdkPrepared?: boolean): Promise<void>
  cancelExport(): Promise<void>
  act(action: () => Promise<unknown>): Promise<void>
}
export function hasGameSettingsDraft(
  state: Pick<DesktopStore, 'settings' | 'savedGamePath' | 'savedQuality'>,
) {
  return (
    state.settings.gamePath !== state.savedGamePath ||
    (state.settings.quality ?? 'auto') !== state.savedQuality
  )
}

let gameSaveTimer: ReturnType<typeof setTimeout> | undefined
let gameWrites = Promise.resolve(false)
let environmentCheck: Promise<void> | undefined

export const useDesktopStore = create<DesktopStore>()(
  immer((set, get) => ({
    sdk: null,
    sdkHasFiles: false,
    sdkChecked: false,
    sdkChecking: false,
    sdkCheckFailed: false,
    sdkCheckError: '',
    sdkPreparing: false,
    sdkDeleting: false,
    sdkResume: false,
    async refreshSdk(mode = 'cached') {
      const gamePath = get().settings.gamePath
      if (get().channel === 'global' || get().sdkPreparing || get().sdkDeleting) return
      if (get().sdkChecking) return environmentCheck
      if (mode === 'cached' && get().sdkChecked) return
      environmentCheck = (async () => {
        set({ sdkChecking: true, sdkCheckFailed: false, sdkCheckError: '' })
        try {
          const sdkHasFiles = await host.sdkHasFiles()
          if (get().settings.gamePath !== gamePath) return
          set({ sdkHasFiles })
          if (!gamePath.trim()) {
            set({ sdk: null })
            return
          }
          const sdk = await host.sdkCheck(mode === 'verify')
          if (get().settings.gamePath === gamePath) set({ sdk, sdkCheckFailed: false })
        } catch (error) {
          const diagnostic =
            error instanceof Error ? String(error.cause ?? error.message) : String(error)
          console.error('Capture environment check failed:', diagnostic)
          if (get().settings.gamePath === gamePath)
            set({ sdkCheckFailed: true, sdkCheckError: diagnostic })
        } finally {
          if (get().settings.gamePath === gamePath) set({ sdkChecking: false, sdkChecked: true })
        }
      })()
      return environmentCheck
    },
    async deleteSdk() {
      if (get().sdkPreparing || get().sdkDeleting || get().state.busy) return
      await get().act(async () => {
        set({ sdkDeleting: true })
        try {
          await host.sdkDelete()
          set({
            sdk: { status: 'missing', received: 0, total: 0, installed: false },
            sdkHasFiles: false,
            sdkCheckFailed: false,
            sdkCheckError: '',
            sdkResume: false,
          })
        } finally {
          set({ sdkDeleting: false })
        }
      })
      await get().refreshSdk('refresh')
    },
    async prepareSdk(startAfter = false) {
      let resume = false
      await get().act(async () => {
        if (get().state.busy) return
        set({
          sdkPreparing: true,
          sdkResume: startAfter,
          sdkCheckFailed: false,
          sdk: {
            ...get().sdk,
            status: get().sdk?.total ? 'downloading' : 'preparing',
            received: 0,
            total: get().sdk?.total ?? 0,
          },
        })
        try {
          const ready = await host.sdkPrepare()
          if (ready) {
            resume = get().sdkResume
            set({
              sdk: { ...get().sdk, status: 'ready', received: 0, total: 0, installed: true },
              sdkHasFiles: true,
              sdkResume: false,
            })
          } else {
            set({
              sdk: {
                status:
                  get().state.stage === 'cancelled'
                    ? (get().state.sdkStatus?.status ?? 'missing')
                    : 'failed',
                received: 0,
                total: get().state.sdkStatus?.total ?? 0,
              },
            })
          }
        } catch (error) {
          set({
            sdk: { ...get().sdk, status: 'failed', received: 0, total: get().sdk?.total ?? 0 },
          })
          throw error
        } finally {
          try {
            set({ sdkHasFiles: await host.sdkHasFiles() })
          } catch (error) {
            console.error('Capture environment inspection failed:', error)
          }
          set({ sdkPreparing: false, sdkResume: false })
        }
      })
      if (get().sdk?.status !== 'failed') await get().refreshSdk('refresh')
      if (resume && get().sdk?.status === 'ready') {
        await get().startExport(true)
      }
    },
    zoom: 100,
    async adjustZoom(direction) {
      try {
        set({ zoom: await host.zoomAdjust({ direction }) })
      } catch (error) {
        wMessage.error(String(error))
      }
    },
    settings: {
      gamePath: desktopBootstrap?.gamePath ?? '',
      quality: desktopBootstrap?.quality ?? 'auto',
    },
    savedGamePath: desktopBootstrap?.gamePath ?? '',
    savedQuality: desktopBootstrap?.quality ?? 'auto',
    saveGameSettings() {
      clearTimeout(gameSaveTimer)
      gameWrites = gameWrites.then(async () => {
        if (!hasGameSettingsDraft(get())) {
          if (get().settings.gamePath && get().detectedQuality === undefined)
            await get().refreshQuality()
          return true
        }
        if (get().state.busy || get().sdkPreparing) return false
        const inputPath = get().settings.gamePath
        const gamePath = inputPath.trim().replace(/^"(.+)"$/, '$1')
        if (gamePath && !/\.exe$/i.test(gamePath)) {
          wMessage.error(tr('settings.invalidPath'))
          return false
        }
        const settings = { ...get().settings, gamePath }
        try {
          const saved = await host.settingsSave(settings)
          set((state) => {
            state.savedGamePath = saved.gamePath
            state.savedQuality = settings.quality ?? 'auto'
            if (state.settings.gamePath === inputPath) state.settings.gamePath = saved.gamePath
          })
          await get().refreshQuality()
          return true
        } catch (error) {
          wMessage.error(error instanceof Error ? error.message : String(error))
          return false
        }
      })
      return gameWrites
    },
    state: { stage: 'ready', busy: false, error: null },
    launchStartedAt: null,
    loaded: false,
    pending: false,
    notice: null,
    acceptState(state) {
      const previous = get().state
      useCaptureStore.getState().setRunning(state.busy && !get().sdkPreparing)
      set({
        state: structuredClone(state),
        launchStartedAt:
          state.busy && state.stage === 'starting'
            ? (get().launchStartedAt ?? performance.now())
            : null,
        ...(get().sdkPreparing && state.busy && state.sdkStatus && get().sdk?.status !== 'stopping'
          ? { sdk: { ...get().sdk, ...state.sdkStatus } }
          : {}),
      })
      if (state.error && state.error !== previous.error)
        wMessage.error(get().sdkPreparing ? tr('desktop.sdk.failedDescription') : state.error)
      const diagnostic = state.collectionDiagnostic
      if (
        !get().sdkPreparing &&
        !get().sdkDeleting &&
        diagnostic &&
        diagnostic.id !== previous.collectionDiagnostic?.id &&
        state.stage === 'failed'
      )
        set({ notice: 'failed' })
      if (previous.stage !== state.stage) {
        if (state.stage === 'gameExited' || state.stage === 'closeFailed')
          set({ notice: state.stage })
        if (state.stage === 'completed') {
          const entry = state.history?.find(
            (item) => !previous.history?.some((old) => old.id === item.id),
          )
          const receipt = state.captureResult
          const uid = receipt?.uid ?? entry?.uid
          if (uid) {
            useCaptureStore.setState({ running: true })
            void (async () => {
              try {
                const { useViewerStore } = await import('./achievements/viewer.ts')
                if (receipt?.achievements !== false)
                  await useViewerStore.getState().acceptCapture(uid)
                if (receipt) {
                  const { useQuestStore } = await import('./quests/viewer.ts')
                  await useQuestStore.getState().load('uid:' + uid)
                  if (!receipt.achievements) await useViewerStore.getState().refreshArchives()
                }
                useCaptureStore.getState().setOpen(false)
                if (receipt && !receipt.quests) wMessage.info(tr('capture.achievementsOnly'))
                else if (receipt && !receipt.achievements) wMessage.info(tr('capture.questsOnly'))
                else wMessage.success(tr('capture.saved'))
              } catch (error) {
                wMessage.error(error instanceof Error ? error.message : tr('ui.storageSaveError'))
              } finally {
                useCaptureStore.getState().setRunning(false)
              }
            })()
          }
        }
        if (state.stage === 'cancelled') {
          const key = get().sdkPreparing ? 'desktop.sdk.cancelled' : 'desktop.cancelled'
          wMessage.info(tr(key))
        }
      }
    },
    dismissNotice: () => set({ notice: null }),
    exportLogs: () =>
      get().act(async () => {
        if (get().state.busy) return
        if (await host.collectionExportLogs({ gamePath: get().settings.gamePath }))
          wMessage.success(tr('desktop.logsSaved'))
      }),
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
              savedQuality: settings.quality ?? 'auto',
              settings: { gamePath: settings.gamePath, quality: settings.quality ?? 'auto' },
              loaded: true,
            })
          if (!receivedState) get().acceptState(state)
          if (!hasGameSettingsDraft(get())) {
            void get().refreshQuality()
          }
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
    detectedQuality: undefined,
    channel: null,
    localTiers: [],
    async refreshQuality(checkRunning = false) {
      const gamePath = get().settings.gamePath
      if (!gamePath.trim()) {
        set({ detectedQuality: undefined, localTiers: [], channel: 'unknown' })
        return []
      }
      const detection = await host.gameQuality({ gamePath, checkRunning }).catch((error) => {
        if (checkRunning) throw error
        return null
      })
      if (get().settings.gamePath === gamePath) {
        const channel =
          detection?.channel ?? (detection?.wegame ? 'wegame' : detection ? 'official' : 'unknown')
        set((state) => {
          state.detectedQuality = detection?.selected ?? null
          state.localTiers = detection?.localTiers ?? []
          if (state.channel !== channel || !state.sdkChecked) {
            state.channel = channel
            state.sdk = null
            state.sdkHasFiles = false
            state.sdkChecked = channel === 'global'
            state.sdkCheckFailed = false
          }
        })
      }
      return detection?.runningPrograms ?? []
    },
    setQuality: (quality) =>
      get().act(async () => {
        if (get().state.busy || (get().settings.quality ?? 'auto') === quality) return
        if (quality !== 'auto') {
          await get().refreshQuality()
          if (
            !get().localTiers.includes(quality) &&
            !(await wDialog.confirm({
              headingKey: 'desktop.quality.unavailableTitle',
              messageKey: 'desktop.quality.unavailableBody',
              confirmKey: 'desktop.quality.continueSwitch',
            }))
          )
            return
        }
        set((state) => {
          state.settings.quality = quality
        })
        await get().saveGameSettings()
      }),
    setGamePath: (path) => {
      set((state) => {
        if (state.settings.gamePath === path) return
        state.sdkChecked = false
        state.sdkChecking = false
        state.sdk = null
        state.sdkCheckFailed = false
        state.sdkResume = false
        state.sdkHasFiles = false
        state.localTiers = []
        state.detectedQuality = undefined
        state.settings.gamePath = path
      })
      clearTimeout(gameSaveTimer)
      gameSaveTimer = setTimeout(() => void get().saveGameSettings(), 500)
    },
    detectPath: (mode = 'manual') =>
      get().act(async () => {
        if (mode === 'auto' && hasGameSettingsDraft(get())) return
        const path = await host.gameDetect()
        if (!path) {
          if (mode === 'auto') return
          throw new Error(tr('desktop.notFound'))
        }
        get().setGamePath(path)
        await get().saveGameSettings()
      }),
    choosePath: () =>
      get().act(async () => {
        const path = await host.gameChoose()
        if (path) {
          get().setGamePath(path)
          await get().saveGameSettings()
        }
      }),
    async startExport(sdkPrepared = false) {
      if (!(await get().saveGameSettings())) return
      let prepare = false
      await get().act(async () => {
        if (get().state.busy || get().notice) return
        if (!get().savedGamePath) {
          wMessage.info(tr('desktop.gamePlaceholder'))
          return
        }
        set({ sdkResume: false })
        const running = await get().refreshQuality(true)
        if (running.length) {
          wMessage.error(
            tr('capture.closePrograms', {
              programs: formatCapturePrograms(running),
            }),
          )
          return
        }
        if (!sdkPrepared && get().channel !== 'global' && !get().sdk) {
          await get().refreshSdk()
          if (get().sdkCheckFailed) return
        }
        if (
          !sdkPrepared &&
          get().sdk &&
          get().sdk?.status !== 'ready' &&
          get().sdk?.status !== 'notApplicable'
        ) {
          if (get().sdk?.status === 'incompatible') {
            wMessage.error(tr('desktop.captureDiagnostics.reason.gameMissing'))
            return
          }
          prepare = true
          return
        }
        const result = await host.exportStart()
        if (result === 'qualityRequired') {
          set({ detectedQuality: null, localTiers: [] })
          wMessage.info(tr('desktop.quality.choose'))
        } else if (result) set({ detectedQuality: result })
      })
      if (prepare) await get().prepareSdk(true)
    },
    async cancelExport() {
      if (get().sdkPreparing) {
        const previous = get().sdk
        set({ sdkResume: false, sdk: { ...previous, status: 'stopping', received: 0, total: 0 } })
        try {
          await host.exportCancel()
        } catch (error) {
          set({ sdk: previous })
          wMessage.error(String(error))
        }
        return
      }
      await get().act(async () => {
        if (get().state.busy) await host.exportCancel()
      })
    },
  })),
)
