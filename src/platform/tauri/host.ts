import {
  commands,
  events,
  PROTOCOL_MAJOR,
  type ErrorCode,
} from '#src/platform/generated/bindings.ts'
import type { Host, HostMessage } from '#src/platform/host.ts'
import { tr } from '#src/i18n/index.ts'

const errorKeys = {
  busy: 'native.running',
  invalidGamePath: 'native.chooseGame',
  invalidSettings: 'native.invalidSettings',
  tooLarge: 'native.tooLarge',
  invalidRequest: 'native.unknownCommand',
  nativeInstallDisabled: 'desktop.update.debugInstallDisabled',
  globalUnsupported: 'capture.globalUnsupported',
  unknownGameChannel: 'native.unknownGameChannel',
  gameRunning: 'native.gameRunning',
  invalidCredentials: 'native.invalidCredentials',
  networkFailed: 'native.networkFailed',
  diagnosticsEmpty: 'settings.diagnosticsEmpty',
  internal: 'desktop.failed',
} as const satisfies Record<ErrorCode, string>

export async function createTauriHost(emit: (message: HostMessage) => void): Promise<Host> {
  if (window.__WUWA_HOST__?.protocolMajor !== PROTOCOL_MAJOR)
    throw new Error(tr('native.protocolMismatch'), { cause: 'Host protocol mismatch' })
  const unsubscribe = await Promise.all([
    events.stateChanged.listen(({ payload }) => emit({ event: 'state', data: payload })),
    events.zoomChanged.listen(({ payload }) => emit({ event: 'zoom', data: payload })),
    events.updateDownloadChanged.listen(({ payload }) =>
      emit({ event: 'updateDownload', data: payload }),
    ),
  ])
  if (import.meta.hot) import.meta.hot.dispose(() => unsubscribe.forEach((dispose) => dispose()))
  return Object.fromEntries(
    Object.entries(commands).map(([name, command]) => [
      name,
      async (...args: unknown[]) => {
        const result = await Reflect.apply(command, undefined, args)
        if (result.status === 'ok') return result.data
        const code: ErrorCode = result.error?.code ?? 'internal'
        const error = new Error(tr(errorKeys[code] ?? errorKeys.internal), {
          cause: result.error?.diagnostic ?? code,
        })
        ;(error as Error & { code: ErrorCode }).code = code
        throw error
      },
    ]),
  ) as Host
}
