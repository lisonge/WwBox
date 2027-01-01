import { captureAvailable } from '#src/lib/environment.ts'
import { create } from 'zustand'
import { host, subscribeUpdateDownload, type UpdateAvailability } from '#src/platform/bridge.ts'
import { tr } from '#src/i18n/index.ts'
import { isTauri } from '#src/lib/environment.ts'
import { wMessage } from '#src/stores/message.ts'
import { useFrontendUpdateStore } from './frontend.ts'

type AvailableUpdate = UpdateAvailability & { release: NonNullable<UpdateAvailability['release']> }
type DownloadStatus = 'idle' | 'failed' | 'downloading' | 'cancelling' | 'ready' | 'restarting'

interface DesktopUpdateStore {
  offer: AvailableUpdate | null
  open: boolean
  manualChecking: boolean
  status: DownloadStatus
  total: number | null
  received: number
  connect(): () => void
  check(manual: boolean): Promise<void>
  reveal(): void
  hide(): void
  defer(): Promise<void>
  dismiss(): Promise<void>
  download(): Promise<void>
  restart(): Promise<void>
}

let connected = false
let startupChecked = false
let checkTask: Promise<void> | undefined
let attemptId: string | undefined

export const useDesktopUpdateStore = create<DesktopUpdateStore>((set, get) => ({
  offer: null,
  open: false,
  manualChecking: false,
  status: 'idle',
  received: 0,
  total: null,
  reveal: () => set({ open: true }),
  hide: () => set({ open: false }),
  async defer() {
    const version = get().offer?.release.version
    get().hide()
    if (version && window.__WUWA_HOST__?.capabilities?.['native.update.defer']) {
      await host.updateDefer({ version }).catch((error) => {
        console.warn('Failed to record deferred update', error)
      })
    }
  },
  connect() {
    if (!captureAvailable || (isTauri && !window.__WUWA_HOST__?.updatesConfigured)) return () => {}
    connected = true
    const unsubscribe = subscribeUpdateDownload((update) => {
      if (update.attemptId !== attemptId) return
      const { status } = get()
      if (update.status === 'downloading') {
        if (status === 'downloading')
          set({ received: update.received ?? 0, total: update.total ?? null })
        return
      }

      attemptId = undefined
      if (update.status === 'ready') {
        set({ status: 'ready', received: update.received ?? 0 })
      } else {
        set({ status: update.status === 'failed' ? 'failed' : 'idle', received: 0, total: null })
        if (update.status === 'cancelled' || status === 'cancelling') set({ open: false })
        else if (update.status === 'failed') wMessage.error(tr(`desktop.update.${update.failure}`))
      }
    })
    if (!startupChecked) {
      startupChecked = true
      void get().check(false)
    }
    return () => {
      connected = false
      unsubscribe()
    }
  },
  async check(manual) {
    if (isTauri && !window.__WUWA_HOST__?.updatesConfigured) {
      if (manual) wMessage.info(tr('desktop.update.updateNotConfigured'))
      return
    }
    if (manual) set({ manualChecking: true })
    checkTask ??= host
      .updateCheck()
      .then(async (result) => {
        if (!connected) return
        const frontend =
          get().manualChecking && !('release' in result && result.release)
            ? await useFrontendUpdateStore.getState().check()
            : null
        if (!connected) return
        const { offer, manualChecking } = get()
        if (result.status !== 'checked') {
          if (
            manualChecking &&
            frontend?.status !== 'ready' &&
            frontend?.status !== 'downloading'
          ) {
            const values = result.status === 'httpError' ? { code: result.httpStatus } : undefined
            wMessage.error(tr(`desktop.update.${result.status}`, values))
          }
          return
        }
        if (!result.release) {
          set({ offer: null, open: false, status: 'idle', received: 0, total: null })
          if (manualChecking && frontend?.code !== 'nativeUpgradeRequired') {
            if (frontend?.status === 'failed') wMessage.error(tr('desktop.update.checkFailed'))
            else if (!frontend || frontend.status === 'current')
              wMessage.info(tr('desktop.update.upToDate'))
          }
          return
        }
        if (offer?.release.version !== result.release.version)
          set({ status: 'idle', received: 0, total: null })
        set({ offer: { ...result, release: result.release }, open: true })
      })
      .catch(() => {
        if (connected && get().manualChecking) wMessage.error(tr('desktop.update.checkFailed'))
      })
      .finally(() => {
        checkTask = undefined
        set({ manualChecking: false })
      })
    await checkTask
  },
  async dismiss() {
    const { status } = get()
    if (status === 'cancelling' || status === 'restarting') return
    if (status !== 'downloading') {
      set({ open: false })
      return
    }
    set({ status: 'cancelling' })
    try {
      await host.updateCancel()
    } catch {
      if (get().status !== 'cancelling') return
      set({ status: 'downloading' })
      wMessage.error(tr('desktop.update.cancelFailed'))
    }
  },
  async download() {
    const { offer, status } = get()
    if (!offer || (status !== 'idle' && status !== 'failed')) return
    const id = crypto.randomUUID()
    attemptId = id
    set({ status: 'downloading', received: 0, total: null })
    try {
      await host.updateDownload({ version: offer.release.version, attemptId: id })
    } catch {
      if (attemptId !== id) return
      attemptId = undefined
      set({ status: 'failed', received: 0, total: null })
      wMessage.error(tr('desktop.update.downloadFailed'))
    }
  },
  async restart() {
    if (window.__WUWA_HOST__?.nativeInstallAllowed === false) {
      wMessage.info(tr('desktop.update.debugInstallDisabled'))
      return
    }
    const { offer, status } = get()
    if (!offer || status !== 'ready') return
    set({ status: 'restarting' })
    try {
      await host.updateRestart({ version: offer.release.version })
    } catch {
      set({ status: 'ready' })
      wMessage.error(tr('desktop.update.restartFailed'))
    }
  },
}))
