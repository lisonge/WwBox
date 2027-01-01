import type { Host, HostMessage } from '#src/platform/host.ts'
import type { DesktopSettings, DesktopState, ResourceTier } from '#src/platform/bridge.ts'
import { tr } from '#src/i18n/index.ts'
import release from '#root/config/ui-release.json' with { type: 'json' }

type Handlers = {
  [K in keyof Host]: (...args: Parameters<Host[K]>) => Awaited<ReturnType<Host[K]>>
}

export function createMockHost(emit: (message: HostMessage) => void, demo = false) {
  const gamePath = 'C:/WeGameApps/rail_apps/Wuthering Waves(2002137)/Wuthering Waves.exe'
  let settings: DesktopSettings = { gamePath, language: 'auto', quality: 'auto' }
  let state: DesktopState = { stage: 'ready', busy: false, error: null }
  const records: Record<string, unknown> = {}
  const questRecords: Record<string, { manualOverrides: Record<string, boolean> }> = {}
  let sdkReady = false
  let zoom = 100
  let timers: ReturnType<typeof setTimeout>[] = []
  const tiers: ResourceTier[] = ['hd', 'uhd']
  function setStage(stage: DesktopState['stage'], busy: boolean) {
    state = { ...state, stage, busy }
    emit({ event: 'state', data: state })
  }
  const unsupported = (): never => {
    throw new Error(tr('common.previewOnly'))
  }
  const handlers: Handlers = {
    questLocalRead: ({ gamePath }) =>
      gamePath && demo
        ? {
            status: 'ready',
            uid: '123456789',
            capturedAt: new Date().toISOString(),
            finishedQuestIds: [164750000, 194750002, 239850000, 256850002],
          }
        : { status: 'unavailable' },
    questArchivesRead: () => JSON.stringify(questRecords),
    questArchiveWrite: (raw) => {
      const data = JSON.parse(raw)
      questRecords[data.uid ? 'uid:' + data.uid : 'default'] = data
      return null
    },
    questArchiveDelete: (key) => {
      delete questRecords[key]
      return null
    },
    archivesRead: () => JSON.stringify(records),
    archiveWrite: (raw) => {
      const data = JSON.parse(raw)
      records[data.uid ? 'uid:' + data.uid : 'default'] = data
      return null
    },
    archiveDelete: (key) => {
      delete records[key]
      return null
    },
    hostInfo: () => ({
      nativeVersion: 'showcase',
      protocolMajor: release.protocolMajor,
      capabilities: {},
      frontendVersion: 'showcase',
      updatesConfigured: false,
      nativeInstallAllowed: false,
      systemLanguage: 'en',
    }),
    frontendStatus: () => ({ status: 'idle', currentVersion: 'showcase' }),
    frontendCheck: unsupported,
    frontendReady: unsupported,
    frontendApply: unsupported,
    frontendRecover: unsupported,
    preferencesSave: (next) => (settings = { ...settings, ...next }),
    themeSet: () => null,
    folderOpen: unsupported,
    collectionOpenDiagnostics: unsupported,
    collectionCopyDiagnostics: unsupported,
    collectionExportLogs: unsupported,
    updateDefer: () => null,
    updateDownload: unsupported,
    updateCancel: unsupported,
    updateRestart: unsupported,
    settingsGet: () => settings,
    settingsSave: (next) => (settings = { ...settings, ...next }),
    stateGet: () => state,
    sdkHasFiles: () => sdkReady,
    sdkDelete: () => {
      sdkReady = false
      return null
    },
    sdkCheck: () => ({
      installed: sdkReady,
      installedVersion: sdkReady ? '4.0.0' : undefined,
      installedBytes: sdkReady ? 1482047245 : undefined,
      availableVersion: '4.0.0',
      status: sdkReady ? 'ready' : 'missing',
      received: 0,
      total: sdkReady ? 0 : 292000000,
    }),
    sdkPrepare: () => {
      sdkReady = true
      return true
    },
    gameChoose: () => gamePath,
    gameDetect: () => gamePath,
    gameQuality: (params) =>
      params.gamePath.trim() === gamePath
        ? { selected: 'hd', localTiers: tiers, channel: 'wegame', wegame: true }
        : null,
    exportStart: () => {
      if (
        (!settings.quality || settings.quality === 'auto') &&
        settings.gamePath.trim() !== gamePath
      )
        return 'qualityRequired'
      state = { ...state, captureResult: undefined }
      setStage('login', true)
      if (demo) {
        timers.forEach(clearTimeout)
        timers = [
          setTimeout(() => setStage('reading', true), 1500),
          setTimeout(() => {
            records['uid:123456789'] = {
              schemaVersion: 3,
              kind: 'account-progress',
              complete: true,
              uid: '123456789',
              capturedAt: new Date().toISOString(),
              resourceFingerprint: 'preview',
              count: 1,
              completedCount: 1,
              starCount: 5,
              groupStates: [],
              achievements: [
                {
                  id: 100101,
                  previousId: 0,
                  nextId: 0,
                  currentProgress: 1,
                  maxProgress: 1,
                  hasGetReward: true,
                  finishTimeRaw: 1,
                },
              ],
            }
            const quests = {
              schemaVersion: 2,
              kind: 'quest-progress',
              uid: '123456789',
              updatedAt: new Date().toISOString(),
              capturedAt: new Date().toISOString(),
              resourceFingerprint: 'preview',
              finishedQuestIds: [164750000, 194750002, 239850000, 256850002],
              manualOverrides: Object.fromEntries(
                Object.entries(questRecords['uid:123456789']?.manualOverrides ?? {}).filter(
                  ([, v]) => v,
                ),
              ),
            }
            questRecords['uid:123456789'] = quests
            state = {
              ...state,
              captureResult: { uid: '123456789', achievements: true, quests: true },
            }
            state.history = [
              {
                id: 'demo-' + Date.now(),
                uid: '123456789',
                exportedAt: new Date().toISOString(),
                completedCount: 1,
                totalCount: 1,
                starCount: 5,
              },
            ]
            setStage('completed', false)
          }, 3500),
        ]
      }
      return settings.quality === 'auto' ? 'hd' : null
    },
    exportCancel: () => {
      timers.forEach(clearTimeout)
      setStage('cancelled', false)
      return null
    },
    zoomGet: () => zoom,
    zoomAdjust: ({ direction }) => {
      zoom =
        direction === 'reset'
          ? 100
          : Math.max(25, Math.min(500, zoom + (direction === 'in' ? 10 : -10)))
      emit({ event: 'zoom', data: zoom })
      return zoom
    },
    updateCheck: () => ({
      status: 'checked',
      release: null,
    }),
  }
  return Object.fromEntries(
    Object.entries(handlers).map(([name, fn]) => [
      name,
      async (...args: unknown[]) => Reflect.apply(fn, undefined, args),
    ]),
  ) as Host
}
