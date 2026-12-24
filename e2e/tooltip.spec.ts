import { accountFixture } from './catalog-helpers.ts'
import { expect, test } from '@playwright/test'
import { buildAchievementCatalog, readCatalog } from '#root/build/public-catalog.ts'
import { createAchievementView } from '#src/features/achievements/lib/model.ts'

test('keyboard tooltips respect the delay, blur and Escape before opening', async ({ page }) => {
  await page.goto('/settings?mock=1')
  const trigger = page.getByTestId('zoom-in')
  const tooltip = page.locator('.w-tooltip:popover-open')
  await expect(trigger).toBeEnabled()
  const now = Date.now()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 1000)
  await page.keyboard.press('Tab')
  await trigger.focus()
  await page.clock.runFor(299)
  await expect(tooltip).toHaveCount(0)
  await page.clock.runFor(1)
  await expect(tooltip).toHaveText('放大')
  await trigger.blur()
  await expect(tooltip).toHaveCount(0)
  await trigger.focus()
  await page.keyboard.press('Escape')
  await page.clock.runFor(500)
  await expect(tooltip).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('pointer down hides a tooltip without consuming the button click', async ({ page }) => {
  await page.goto('/settings?mock=1')
  const trigger = page.getByTestId('zoom-in')
  const tooltip = page.locator('.w-tooltip:popover-open')
  await trigger.hover()
  await expect(tooltip).toHaveText('放大')
  await page.mouse.down()
  await expect(tooltip).toHaveCount(0)
  await page.mouse.up()
  await expect(page.getByTestId('zoom-value')).toHaveText('110%')
})

test('SVG completion tooltips open, position, dismiss and reopen without errors', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const data = createAchievementView(buildAchievementCatalog(await readCatalog()))
  const categoryId = data.categories[0].id
  for (const item of data.achievements) {
    if (item.categoryId === categoryId) item.status = 'completed'
  }
  await page.goto('/achievements')
  await page.getByTestId('导入成就 JSON 文件').setInputFiles({
    name: 'achievements.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(accountFixture(data))),
  })
  const menu = page.getByTestId('打开导航')
  if (await menu.isVisible()) await menu.click()
  const icon = page.locator('.category-nav-row').first().locator('.nav-completion-icon')
  const tooltip = page.locator('.w-tooltip:popover-open')
  await icon.hover()
  await expect(tooltip).toHaveText('已完成')
  await expect(tooltip).toBeVisible()
  await expect
    .poll(async () => {
      const iconBox = (await icon.boundingBox())!
      const tooltipBox = (await tooltip.boundingBox())!
      return (await tooltip.getAttribute('data-side')) === 'top'
        ? tooltipBox.y + tooltipBox.height <= iconBox.y
        : tooltipBox.y >= iconBox.y + iconBox.height
    })
    .toBe(true)
  await page.mouse.move(0, 0)
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  await icon.hover()
  await expect(tooltip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  expect(errors).toEqual([])
})
