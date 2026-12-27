import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { buildAchievementCatalog, readCatalog } from '#root/build/public-catalog.ts'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  const body = JSON.stringify(buildAchievementCatalog(await readCatalog()))
  await page.route(catalogMetadata.url, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body,
    }),
  )
})

test('shared navigation survives page changes and keeps content inside the workspace', async ({
  page,
}, testInfo) => {
  await page.goto('/')
  const navigation = page.getByTestId('app-navigation')
  await navigation.evaluate((element) => element.setAttribute('data-instance', 'original'))
  for (const [icon, path] of [
    ['achievements', '/achievement'],
    ['settings', '/settings'],
    ['home', '/'],
  ]) {
    await page.getByTestId(`app-nav-${icon}`).click()
    await expect(page).toHaveURL(path!)
    await expect(navigation).toHaveAttribute('data-instance', 'original')
    await expect(navigation.locator('[data-selected=true]')).toHaveCount(1)
    await expect(page.getByTestId(`app-nav-${icon}`)).toHaveAttribute('data-selected', 'true')
  }
  await page.goBack()
  await expect(page.getByTestId('theme-options')).toBeVisible()
  await page.goForward()
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  for (const width of [1440, 920, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.getByTestId('app-nav-achievements').click()
    await expect(page.locator('.achievement-row').first()).toBeVisible()
    const nav = (await navigation.boundingBox())!
    const content = (await page.getByTestId('app-content').boundingBox())!
    if (width >= 640) expect(content.x).toBe(nav.x + nav.width)
    else expect(content.y + content.height).toBe(nav.y)
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight,
      ),
    ).toBe(true)
    if (width <= 900) {
      await page.getByTestId('打开导航').click()
      await expect
        .poll(async () => (await page.locator('.sidebar').boundingBox())!.x)
        .toBeGreaterThanOrEqual(content.x)
      await page.getByTestId('收起导航').click({ position: { x: content.width - 5, y: 10 } })
      await expect
        .poll(async () => {
          const box = (await page.locator('.sidebar').boundingBox())!
          return box.x + box.width
        })
        .toBeLessThanOrEqual(content.x)
    }
    await page.screenshot({ path: testInfo.outputPath(`layout-${width}.png`) })
  }
})
