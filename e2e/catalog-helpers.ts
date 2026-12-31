import type { APIResponse, Page, Request } from '@playwright/test'
import { createAchievementView, parseCatalog } from '#src/features/achievements/lib/model.ts'
import { exportPayload, type AchievementView } from '#src/features/achievements/lib/data.ts'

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

export async function receiveAccount(page: Page, payload: unknown) {
  const port = new URL(page.url()).port
  await page.route(
    '**/v1/export',
    (route) =>
      route.fulfill({
        json: {
          version: 1,
          transferId: 'a'.repeat(32),
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          payload,
        },
      }),
    { times: 1 },
  )
  await page.route('**/v1/ack', (route) => route.fulfill({ status: 204 }), { times: 1 })
  await page.evaluate((port) => {
    location.hash = 'handoff=v1&port=' + port + '&key=' + 'a'.repeat(64)
  }, port)
  await page.getByTestId('confirm-desktop-import').click()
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
