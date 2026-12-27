import { expect, test } from '@playwright/test'
import { revealToolbarActions, openGameSettings } from './select-helpers.ts'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    sessionStorage.setItem(
      'wuwa-desktop-preview-settings',
      JSON.stringify({ gamePath: 'C:/Preview/Game.exe', language: 'zh-CN' }),
    ),
  )
})

for (const route of ['/achievement', '/achievement/export']) {
  test(`external icon link clears pointer focus after returning on ${route}`, async ({
    page,
    context,
  }) => {
    await context.route('https://github.com/lisonge/WwBox', (route) =>
      route.fulfill({ body: 'Repository' }),
    )
    await page.goto(route)
    await revealToolbarActions(page)
    const link = page.locator('.open-source-link')
    await link.hover()
    await expect(link).toHaveText('开放源代码')
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()])
    await popup.waitForLoadState()
    await popup.close()
    await page.bringToFront()
    await page.mouse.move(0, 0)
    await expect(link).not.toBeFocused()
    await page.waitForTimeout(400)
    await expect(page.locator('.w-tooltip')).toHaveCount(0)

    await revealToolbarActions(page)
    await page.keyboard.press('Tab')
    await link.focus()
    await expect(link).toBeFocused()
    await expect(link).toHaveText('开放源代码')
    await page.keyboard.press('Escape')
    await expect(page.locator('.w-tooltip')).toHaveCount(0)
  })
}

test('restored pointer focus does not reopen a button tooltip', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  await expect(page.locator('#game-path')).toBeEnabled()
  const trigger = page.getByTestId('resource-quality')
  await trigger.click()
  await trigger.click()
  await page.mouse.move(0, 0)
  await trigger.evaluate((element) => {
    element.blur()
    element.focus()
  })
  await expect(trigger).toBeFocused()
  await page.waitForTimeout(400)
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
})

test('buttons clear pointer focus and preserve keyboard activation', async ({ page }) => {
  await page.goto('/achievement')
  const trigger = page.getByTestId('版本筛选')
  await trigger.click()
  await expect(trigger).toHaveAttribute('data-expanded', 'true')
  await expect(trigger).not.toBeFocused()
  await page.getByTestId('搜索成就').click()
  await expect(trigger).toHaveAttribute('data-expanded', 'false')
  await expect(trigger).not.toBeFocused()

  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('data-expanded', 'true')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Space')
  await expect(trigger).toHaveAttribute('data-expanded', 'false')
  await expect(trigger).toBeFocused()
})

test('select keeps keyboard control after opening with a pointer', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const trigger = page.getByTestId('resource-quality')
  await trigger.click()
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('data-value', 'auto')
  await expect(trigger).toHaveAttribute('data-expanded', 'false')
  await expect(trigger).toBeFocused()
})

test('desktop action buttons clear pointer focus and still run their action', async ({ page }) => {
  await page.goto('/settings?mock=1')
  const button = page.getByTestId('zoom-in')
  await button.click()
  await expect(page.getByTestId('zoom-value')).toHaveText('110%')
  await expect(button).not.toBeFocused()
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('zoom-value')).toHaveText('120%')
  await expect(button).toBeFocused()
})
