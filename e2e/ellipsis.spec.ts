import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { expect, test } from '@playwright/test'
import { buildAchievementCatalog, readCatalog } from '#root/build/public-catalog.ts'
import de from '#src/i18n/de.json' with { type: 'json' }
import zh from '#src/i18n/zh-CN.json' with { type: 'json' }
import { selectValue, openCapture } from './select-helpers.ts'

test('desktop capture description wraps and translates without an overflow tooltip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/achievement?mock=1')
  await openCapture(page)
  const description = page.locator('.desktop-description')
  await expect(description).toHaveText(zh.desktop.captureStatus.ready.body)
  await selectValue(page, page.locator('.w-language-switch'), 'de')
  await openCapture(page)
  await expect(description).toHaveText(de.desktop.captureStatus.ready.body)
  await expect(description).toHaveCSS('white-space', 'normal')
  await expect(description).toHaveCSS('overflow-wrap', 'anywhere')
  const narrowHeight = await description.evaluate((element) => element.clientHeight)
  expect(await description.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  )
  await page.clock.install()

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await description.hover()
    await page.clock.runFor(500)
    await expect(description).toHaveText(de.desktop.captureStatus.ready.body)
    await expect(description).not.toHaveAttribute('data-truncated')
    await expect(description).not.toHaveAttribute('title')
    await expect(page.locator('.w-tooltip')).toHaveCount(0)
  }
  await expect
    .poll(() => description.evaluate((element) => element.clientHeight))
    .toBeLessThan(narrowHeight)
})

test('sidebar ellipsis tooltip follows actual overflow, resizing and language changes', async ({
  page,
}) => {
  // Keep label lengths deterministic without depending on a private account export.
  const data = buildAchievementCatalog(await readCatalog())
  const group = data.categories[0].groups[0]
  const original = '用于验证侧栏宽度变化时省略提示的成就分组'
  const translated =
    'Eine ausführliche Erfolgsgruppe zum Prüfen des vollständigen Textes im Hinweis'
  group.texts['zh-Hans'] = { title: original }
  group.texts.de = { title: translated }
  await page.route(catalogMetadata.url, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(data),
    }),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/achievement')
  const label = page.locator('.sub-navigation .nav-label').first()
  const sidebar = page.locator('.sidebar')
  const resize = async (width: number) => {
    await page.locator('.sidebar-resize-handle').hover()
    await page.mouse.down()
    await page.mouse.move((await sidebar.boundingBox())!.x + width + 5, 100)
    await page.mouse.up()
    await expect(sidebar).toHaveCSS('width', `${width}px`)
  }
  await resize(240)
  await expect(label).toHaveAttribute('data-truncated', 'true')
  await label.hover()
  await expect(page.locator('.w-tooltip:popover-open')).toHaveText(original)

  await resize(420)
  await expect(label).toHaveAttribute('data-truncated', 'false')
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  await label.hover()
  await page.clock.install()
  await page.clock.runFor(500)
  await expect(page.locator('.w-tooltip')).toHaveCount(0)

  // A longer translation can overflow the same container without a viewport change.
  await selectValue(page, page.locator('.w-language-switch'), 'de')
  await expect(label).toHaveText(translated)
  await expect(label).toHaveAttribute('data-truncated', 'true')
  await label.hover()
  await expect(page.locator('.w-tooltip:popover-open')).toHaveText(translated)
  await page.mouse.move(0, 0)
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  await expect(label).not.toHaveAttribute('title')
})
