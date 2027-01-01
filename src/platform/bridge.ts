import { isLanguage } from '#src/i18n/index.ts'
import { desktopBootstrap } from '#src/lib/bootstrap.ts'
import { isTauri, isShowcase, isTestHost, isMockHost } from '#src/lib/environment.ts'
import { lazyHost, type Host, type HostMessage } from './host.ts'
import type {
  DesktopSettings_Serialize as DesktopSettings,
  DesktopState_Serialize as DesktopState,
  UpdateDownload,
} from './generated/bindings.ts'
export type {
  ResourceTier,
  GameSettingsRequest,
  SdkStatus,
  UpdateDownload,
  DesktopSettings_Serialize as DesktopSettings,
  DesktopState_Serialize as DesktopState,
  HistoryEntry_Serialize as HistoryEntry,
  CollectionDiagnostic_Serialize as CollectionDiagnostic,
  FrontendStatus_Serialize as FrontendStatus,
} from './generated/bindings.ts'
export type CollectionNotice = Extract<
  import('./generated/bindings.ts').CollectionStage,
  'gameExited' | 'closeFailed' | 'failed'
>
export type CollectionStage = Exclude<
  import('./generated/bindings.ts').CollectionStage,
  CollectionNotice | 'ready' | 'completed' | 'cancelled' | 'sdkReady'
>
export type UpdateCheck = import('./generated/bindings.ts').UpdateCheck_Serialize
export type UpdateAvailability = Extract<UpdateCheck, { status: 'checked' }>

const listeners = new Set<(state: DesktopState) => void>()
const zoomListeners = new Set<(percent: number) => void>()
const updateListeners = new Set<(state: UpdateDownload) => void>()
function emit(message: HostMessage) {
  if (message.event === 'state') listeners.forEach((fn) => fn(message.data))
  if (message.event === 'zoom') zoomListeners.forEach((fn) => fn(message.data))
  if (message.event === 'updateDownload') updateListeners.forEach((fn) => fn(message.data))
}
let adapter: Promise<Host> | undefined
export const host = lazyHost(
  () =>
    (adapter ??= isTauri
      ? import('#src/platform/tauri/host.ts').then((m) => m.createTauriHost(emit))
      : isTestHost
        ? import('#src/platform/mock/test-host.ts').then((m) => m.createTestHost(emit))
        : isMockHost
          ? import('#src/platform/mock/host.ts').then((m) => m.createMockHost(emit, isShowcase))
          : import('#src/platform/browser/host.ts').then((m) => m.createBrowserHost())),
)
let initialSettings: Promise<DesktopSettings> | undefined
export const getInitialDesktopSettings = () =>
  (initialSettings ??=
    desktopBootstrap && isLanguage(desktopBootstrap.language)
      ? Promise.resolve(desktopBootstrap)
      : host.settingsGet())
export function subscribe(listener: (state: DesktopState) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function subscribeZoom(listener: (value: number) => void) {
  zoomListeners.add(listener)
  return () => {
    zoomListeners.delete(listener)
  }
}
export function subscribeUpdateDownload(listener: (state: UpdateDownload) => void) {
  updateListeners.add(listener)
  return () => {
    updateListeners.delete(listener)
  }
}
