import { create } from 'zustand'
import { host, type FrontendStatus } from '#src/platform/bridge.ts'
import { isTauri } from '#src/lib/environment.ts'
import { tr } from '#src/i18n/index.ts'
import { wMessage } from '#src/stores/message.ts'

interface FrontendUpdateStore {
  state: FrontendStatus | null
  open: boolean
  manualChecking: boolean
  checkManual(): Promise<void>
  reveal(): void
  hide(): void
  connect(): () => void
  check(): Promise<FrontendStatus | null>
  apply(): Promise<void>
  recover(): Promise<void>
}
let refreshTask: Promise<FrontendStatus> | undefined
let checkTask: Promise<FrontendStatus | null> | undefined
function refresh() {
  return (refreshTask ??= host
    .frontendStatus()
    .then((state) => {
      useFrontendUpdateStore.setState((previous) => ({
        state,
        open: previous.open || (state.status === 'ready' && previous.state?.status !== 'ready'),
      }))
      return state
    })
    .finally(() => {
      refreshTask = undefined
    }))
}

export const useFrontendUpdateStore = create<FrontendUpdateStore>((set, get) => ({
  state: null,
  open: false,
  manualChecking: false,
  async checkManual() {
    if (get().manualChecking) return
    if (!isTauri || !window.__WUWA_HOST__?.updatesConfigured) {
      wMessage.info(tr('desktop.frontend.updateNotConfigured'))
      return
    }
    set({ manualChecking: true })
    try {
      const state = await get().check()
      if (state?.code === 'nativeUpgradeRequired') return
      if (state?.status === 'ready' || state?.status === 'downloading') get().reveal()
      else if (state?.status === 'current') wMessage.info(tr('desktop.update.upToDate'))
      else wMessage.error(tr('desktop.frontend.checkFailed'))
    } finally {
      set({ manualChecking: false })
    }
  },
  reveal: () => set({ open: true }),
  hide: () => set({ open: false }),
  connect() {
    if (!isTauri || !window.__WUWA_HOST__?.updatesConfigured) return () => {}
    const report = (error: unknown) =>
      console.error(error instanceof Error ? (error.cause ?? error) : error)
    void host
      .frontendReady({ version: window.__WUWA_HOST__!.frontendVersion })
      .then(refresh)
      .catch(report)
    const timer = setInterval(() => {
      if (!checkTask) void refresh().catch(report)
    }, 2000)
    return () => clearInterval(timer)
  },
  check() {
    if (!isTauri || !window.__WUWA_HOST__?.updatesConfigured) return Promise.resolve(null)
    if (get().state?.status === 'ready' || get().state?.status === 'downloading')
      return Promise.resolve(get().state)
    return (checkTask ??= (async () => {
      try {
        await host.frontendCheck()
        let state = await refresh()
        while (state.status === 'checking') {
          await new Promise((resolve) => setTimeout(resolve, 500))
          state = await refresh()
        }
        if (state.status === 'ready' || state.status === 'downloading') set({ open: true })
        return state
      } catch {
        const state: FrontendStatus = {
          status: 'failed',
          currentVersion: window.__WUWA_HOST__!.frontendVersion,
          code: 'checkFailed',
        }
        set({ state })
        return state
      }
    })().finally(() => {
      checkTask = undefined
    }))
  },
  async apply() {
    try {
      await host.frontendApply()
    } catch {
      wMessage.error(tr('desktop.frontend.applyFailed'))
    }
  },
  async recover() {
    try {
      await host.frontendRecover()
    } catch {
      wMessage.error(tr('desktop.frontend.recoverFailed'))
    }
  },
}))
