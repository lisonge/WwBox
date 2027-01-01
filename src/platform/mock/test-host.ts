import type { Host, HostMessage } from '#src/platform/host.ts'
import { tr } from '#src/i18n/index.ts'
type Message = HostMessage | { id: string; result?: unknown; error?: string; event?: undefined }
declare global {
  interface Window {
    __WUWA_TEST_HOST__?: {
      webview?: {
        postMessage(message: unknown): void
        addEventListener(type: 'message', listener: (event: MessageEvent<Message>) => void): void
      }
    }
  }
}
export function createTestHost(emit: (message: HostMessage) => void): Host {
  const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>()
  const webview = window.__WUWA_TEST_HOST__!.webview!
  webview.addEventListener('message', ({ data }) => {
    if (data.event) {
      emit(data)
      return
    }
    const callback = pending.get(data.id)
    if (!callback) return
    pending.delete(data.id)
    if (data.error) callback.reject(new Error(data.error))
    else callback.resolve(data.result)
  })
  return new Proxy({} as Host, {
    get: (_, name: string) =>
      name === 'then'
        ? undefined
        : (params?: unknown) =>
            new Promise((resolve, reject) => {
              const method = name.replace(/[A-Z]/, (c) => '.' + c.toLowerCase())
              const id = crypto.randomUUID()
              const timeout = setTimeout(() => {
                pending.delete(id)
                reject(new Error(tr('common.requestTimeout')))
              }, 30000)
              pending.set(id, {
                resolve: (value) => {
                  clearTimeout(timeout)
                  resolve(value)
                },
                reject: (error) => {
                  clearTimeout(timeout)
                  reject(error)
                },
              })
              webview.postMessage({ id, method, params })
            }),
  })
}
