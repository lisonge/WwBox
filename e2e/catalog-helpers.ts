import type { AccountData } from '#src/core/accounts/achievements.ts'
import type { APIResponse, Page, Request } from '@playwright/test'
import { createAchievementView, parseCatalog } from '#src/core/catalog/model.ts'
import { exportPayload, type AchievementView } from '#src/core/accounts/achievement-view.ts'

export const catalogUrl = '/data/build/achievement-catalog.json'

export async function serveGameFont({ page }: { page: Page }) {
  await page.route('**/font/H7GBK-Heavy.ttf', (route) =>
    route.fulfill({
      path: 'src/assets/fonts/H7GBK-Heavy.ttf',
      contentType: 'font/ttf',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
}

// Vite serves the URL module and the JSON data at the same pathname in development.
export function requestPath(request: Request) {
  const url = new URL(request.url())
  return url.pathname + url.search
}

export async function seedAccount(page: Page, data: AccountData) {
  await page.getByTestId('成就列表').waitFor({ state: 'attached' })
  await page.evaluate(async (data) => {
    const viewerPath = '/src/stores/achievements/viewer.ts'
    const archivesPath = '/src/core/archives/achievements.ts'
    const { useViewerStore, flushAchievementEdits } = (await import(
      viewerPath
    )) as typeof import('#src/stores/achievements/viewer.ts')
    const { saveArchive } = (await import(
      archivesPath
    )) as typeof import('#src/core/archives/achievements.ts')
    await flushAchievementEdits()
    const { conflict } = await saveArchive(data)
    if (conflict) throw new Error('Fixture is older than the saved archive')
    await useViewerStore.getState().refreshArchives({ resetPosition: true })
  }, data)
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
