import type { Host, HostMessage } from '#src/platform/host.ts'
import type { DesktopSettings } from '#src/platform/bridge.ts'
import { tr } from '#src/i18n/index.ts'
import release from '#root/config/ui-release.json' with { type: 'json' }

type Handlers = {
  [K in keyof Host]: (...args: Parameters<Host[K]>) => Awaited<ReturnType<Host[K]>>
}

export function createMockHost(emit: (message: HostMessage) => void, demo = false) {
  const gamePath = 'C:/WeGameApps/rail_apps/Wuthering Waves(2002137)/Wuthering Waves.exe'
  let settings: DesktopSettings = { gamePath, language: 'auto' }
  const records: Record<string, unknown> = {}
  const questRecords: Record<string, { manualOverrides: Record<string, boolean> }> = {}
  let zoom = 100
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
    achievementNetworkRead: ({ gamePath }) =>
      gamePath && demo
        ? {
            uid: '123456789',
            userName: 'U544301875A',
            capturedAt: new Date().toISOString(),
            resourceFingerprint: 'preview',
            finishCount: 1,
            starCount: 5,
            groups: [],
            achievements: [
              {
                id: 100101,
                finishTime: 1,
                isReceive: true,
                progress: 1,
              },
            ],
            chestCounts: [],
            chestSlots: [],
            explore: [],
          }
        : (() => {
            throw new Error(tr('common.previewOnly'))
          })(),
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
    updateDefer: () => null,
    updateDownload: unsupported,
    updateCancel: unsupported,
    updateRestart: unsupported,
    settingsGet: () => settings,
    settingsSave: (next) => (settings = { ...settings, ...next }),
    stateGet: () => ({ busy: false }),
    gameChoose: () => gamePath,
    gameDetect: () => settings.gamePath || gamePath,
    gameDetectAll: () => {
      const path = settings.gamePath || gamePath
      return [{ path, channel: path === gamePath ? 'wegame' : 'unknown' }]
    },
    gameChannel: (params) => (params.gamePath.trim() === gamePath ? 'wegame' : 'unknown'),
    diagnosticsExport: () => null,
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
