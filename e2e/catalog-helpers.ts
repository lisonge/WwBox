import type { APIResponse, Request } from '@playwright/test'
import { createAchievementView, parseCatalog } from '#src/features/achievements/lib/model.ts'
import { exportPayload, type AchievementView } from '#src/features/achievements/lib/data.ts'

export const catalogUrl = '/data/build/achievement-catalog.json'

// Vite serves the URL module and the JSON data at the same pathname in development.
export function requestPath(request: Request) {
  const url = new URL(request.url())
  return url.pathname + url.search
}

export function disableFilePickers() {
  Reflect.deleteProperty(window, 'showOpenFilePicker')
  Reflect.deleteProperty(window, 'showSaveFilePicker')
}

export function accountFixture(data: AchievementView) {
  return exportPayload({
    ...data,
    achievements: data.achievements.map((item) => ({
      ...item,
      hasGetReward: item.status === 'reward_claimed',
      finishTimeRaw: ['completed', 'reward_claimed'].includes(item.status)
        ? Math.floor(Date.parse(data.capturedAt) / 1000)
        : null,
    })),
  })
}

export async function readCatalogResponse(response: APIResponse) {
  return parseCatalog(await response.json())
}

export async function readPreviewResponse(response: APIResponse) {
  return createAchievementView(await readCatalogResponse(response))
}
