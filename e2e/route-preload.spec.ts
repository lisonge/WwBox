import { expect, test } from '@playwright/test'
import { catalogUrl, requestPath } from './catalog-helpers.ts'

test('web routes preload after the first page commits without initializing unopened features', async ({
  page,
}) => {
  const requested: string[] = []
  page.on('request', (request) => requested.push(requestPath(request)))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const isHome = (url: URL) => url.pathname === '/src/app/HomePage.tsx'
  await page.route(isHome, async (route) => {
    await gate
    await route.continue()
  })
  const homeRequest = page.waitForRequest((request) => isHome(new URL(request.url())))
  try {
    await page.goto('/#handoff=invalid', { waitUntil: 'commit' })
    await homeRequest
    expect(requested).not.toContain('/src/app/SettingsPage.tsx')
    expect(requested).not.toContain('/src/app/AchievementsPage.tsx')
    expect(requested).not.toContain('/src/app/QuestsPage.tsx')
  } finally {
    release()
  }
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  for (const module of [
    'SettingsPage',
    'ViewerRoute',
    'AchievementsPage',
    'QuestsPage',
    'NotFound',
  ])
    await expect.poll(() => requested.includes(`/src/app/${module}.tsx`)).toBe(true)
  // Wait for the viewer store itself to evaluate, including its former URL side effect.
  await page.evaluate(async (path) => {
    await import(path)
  }, '/src/stores/achievements/viewer.ts')
  await expect(page).toHaveURL('/#handoff=invalid')
  expect(requested).not.toContain(catalogUrl)
  expect(requested).not.toContain('/data/build/quest-catalog.json')
  expect(requested).not.toContain('/src/platform/browser-host.ts')
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name)),
  ).not.toContain('wwbox-achievements')
  await page.getByTestId('app-nav-settings').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await expect(page.locator('.app-route')).toHaveCSS('animation-name', 'app-route-enter')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByTestId('app-nav-home').click()
  await expect(page.locator('.app-route')).toHaveCSS('animation-name', 'none')
  await page.goto('/achievement#handoff=invalid')
  await expect(page.locator('.w-message[data-type=error]')).toContainText('接收链接无效')
  await expect(page).toHaveURL('/achievement')
})
