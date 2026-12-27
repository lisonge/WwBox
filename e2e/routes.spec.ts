import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { expect, test } from '@playwright/test'

for (const path of ['/achievement', '/achievement/']) {
  test(`viewer consumes the download action before loading ${path}`, async ({ page }) => {
    const isViewerModule = (url: URL) => url.pathname === '/src/app/AchievementsPage.tsx'
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(isViewerModule, async (route) => {
      await gate
      await route.continue()
    })
    const moduleRequested = page.waitForRequest((request) => isViewerModule(new URL(request.url())))
    try {
      await page.goto(`${path}?source=desktop&download=1#downloads`, { waitUntil: 'commit' })
      await moduleRequested
      await expect(page).toHaveURL(`${path}?source=desktop#downloads`)
      await expect(page.getByTestId('export-tool-download-dialog')).toHaveCount(0)
    } finally {
      release()
    }
    const downloads = page.getByTestId('export-tool-download-dialog')
    await expect(downloads).toBeVisible()
    await expect(downloads.locator('a')).toHaveCount(3)
    await page.getByTestId('close-export-tool-download-dialog').click()
    await expect(downloads).toHaveCount(0)
    await page.goto('/missing')
    await expect(page.getByText('找不到页面')).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(`${path}?source=desktop#downloads`)
    await expect(page.getByTestId('export-tool-intro')).toBeVisible()
    await expect(downloads).toHaveCount(0)
  })
}

test('viewer preloads settings without connecting the desktop host', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  await page.goto('/achievement')
  await expect(page.locator('.achievement-row').first()).toBeVisible()
  await expect.poll(() => requests.includes('/src/app/SettingsPage.tsx')).toBe(true)
  expect(requests).not.toContain('/src/platform/browser-host.ts')
})

test('legacy export route redirects into the achievement module', async ({ page }) => {
  await page.goto('/achievement/export?mock=1')
  await expect(page).toHaveURL('/achievement?mock=1')
  await expect(page.getByTestId('capture-open')).toBeVisible()
  await expect(page.getByTestId('app-navigation').locator('a')).toHaveCount(4)
})

test('old achievement paths preserve desktop handoff and query options', async ({ page }) => {
  await page.goto('/achievements?source=desktop#handoff=v1&port=14231&key=' + 'a'.repeat(64))
  await expect(page.getByTestId('desktop-import-dialog')).toBeVisible()
  await expect(page).toHaveURL('/achievement?source=desktop')
  await page.getByTestId('cancel-desktop-import').click()

  await page.goto('/achievements/export?mock=1')
  await expect(page).toHaveURL('/achievement?mock=1')
  await expect(page.getByTestId('capture-open')).toBeVisible()
})

test('404 routes load independently and link back to the toolbox', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))

  for (const path of [
    '/404',
    '/missing/page',
    '/achievement/1/EA1oz31DABWF',
    '/achievements/1/EA1oz31DABWF',
    '/map/1/BAgF',
    '/desktop',
    '/index.html',
    '/achievement/index.html',
    '/achievement/export/index.html',
    '/settings/index.html',
  ]) {
    await page.goto(path)
    await expect(page.getByText('找不到页面')).toBeVisible()
    await expect(page).toHaveTitle('找不到页面')
  }
  expect(requests).toContain('/src/app/NotFound.tsx')
  expect(
    requests.filter(
      (path) => path === catalogMetadata.url || path === '/src/platform/browser-host.ts',
    ),
  ).toEqual([])

  await page.getByText('返回首页').click()
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')
  await page.goBack()
  await expect(page.getByText('找不到页面')).toBeVisible()
})
