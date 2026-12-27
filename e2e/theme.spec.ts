import { expect, test } from '@playwright/test'
import { revealToolbarActions, selectValue } from './select-helpers.ts'
for (const route of ['/achievement', '/settings']) {
  test(`theme modes follow system and persist on ${route}`, async ({ page, context }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(route)
    await expect(
      page.locator(route === '/achievement' ? '.workspace' : '[data-testid=settings-page]'),
    ).toBeVisible()
    const root = page.locator('html')
    const trigger = page.getByTestId('theme-options')
    await expect(root).toHaveAttribute('data-theme-mode', 'auto')
    await expect(root).toHaveAttribute('data-theme', 'dark')
    await revealToolbarActions(page)
    await expect(trigger).toBeVisible()
    await expect(trigger.locator('button')).toHaveCount(3)
    await expect(page.getByTestId('theme-auto')).toHaveAttribute('data-selected', 'true')
    await page.screenshot({ path: testInfo.outputPath('dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(root).toHaveAttribute('data-theme', 'light')
    await selectValue(page, trigger, 'dark')
    await page.reload()
    await expect(root).toHaveAttribute('data-theme-mode', 'dark')
    await expect(root).toHaveCSS('color-scheme', 'dark')
    await selectValue(page, trigger, 'light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(root).toHaveAttribute('data-theme', 'light')
    const other = await context.newPage()
    await other.goto(route)
    await expect(other.locator('html')).toHaveAttribute('data-theme-mode', 'light')
    await selectValue(page, trigger, 'auto')
    await expect(root).toHaveAttribute('data-theme', 'dark')
    await expect(other.locator('html')).toHaveAttribute('data-theme-mode', 'auto')
    await other.close()
  })
}
