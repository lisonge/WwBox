import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { expect, test } from '@playwright/test'

test('home opens Windows client download sources', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('home-download-windows').click()
  await expect(page.getByTestId('export-tool-download-dialog')).toBeVisible()
  await expect(page.getByTestId('export-tool-download-github')).toHaveAttribute(
    'href',
    'https://github.com/lisonge/WwBox/releases/latest',
  )
  await page.getByTestId('close-export-tool-download-dialog').click()
  await expect(page.getByTestId('export-tool-download-dialog')).not.toBeVisible()
  await expect(page.getByTestId('toolbox-home')).toContainText(
    '从游戏进程采集数据，筛选未完成成就，追踪收集进度',
  )
})

test('toolbox starts without achievement data and connects all feature pages', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  await page.goto('/')
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  await expect(page).toHaveTitle('呜呜工具箱')
  expect(requests).not.toContain(catalogMetadata.url)
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name)),
  ).not.toContain('wwbox-achievements')
  await page.getByTestId('app-navigation').locator('a[href="/settings"]').click()
  await expect(page).toHaveTitle('设置')
  await expect(page.getByTestId('theme-options')).toBeVisible()
  await page.getByTestId('app-navigation').locator('a[href="/"]').click()
  await page.getByTestId('app-navigation').locator('a[href="/achievement"]').click()
  await expect(page.locator('.achievement-row').first()).toBeVisible()
  await page.reload()
  await expect(page.locator('.achievement-row').first()).toBeVisible()
  await page.getByTestId('app-navigation').locator('a[href="/"]').click()
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
})
