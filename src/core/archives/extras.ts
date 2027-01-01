import { read, withArchives } from '#src/platform/browser/database.ts'
import type { NetworkCaptureData } from '#src/core/capture/network.ts'

export type CaptureEntry = Pick<NetworkCaptureData, 'uid' | 'capturedAt'> & { key: string }

async function history(extras: IDBObjectStore): Promise<CaptureEntry[]> {
  const entries = await read(extras.get('history'))
  return Array.isArray(entries) ? entries : []
}

export function readCaptureHistory() {
  return withArchives('readonly', (_, __, extras) => history(extras))
}

export async function saveExtras(capture: NetworkCaptureData) {
  return withArchives('readwrite', async (_, __, extras) => {
    const { uid, capturedAt } = capture
    const key = `${uid}@${capturedAt}`
    const previous = await history(extras)
    const entries = [
      { key, uid, capturedAt },
      ...previous.filter((item) => item.key !== key),
    ].slice(0, 100)
    extras.put(capture, key)
    extras.put(entries, 'history')
  })
}
