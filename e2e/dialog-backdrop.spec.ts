import { expect, test } from '@playwright/test'
import { openCapture } from './select-helpers.ts'

test('capture ignores backdrop clicks and still closes with Escape', async ({ page }) => {
  await page.goto('/achievement?mock=1')
  await openCapture(page)
  const dialog = page.getByTestId('capture-dialog')
  await page.mouse.click(2, 2)
  await expect(dialog).toHaveAttribute('data-state', 'open')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('capture settings stay in the dialog and return to capture after saving', async ({ page }) => {
  await page.goto('/achievement?mock=1')
  await openCapture(page)
  const settings = page.getByTestId('capture-dialog')
  await expect(settings).toBeVisible()
  await expect(page).toHaveURL('/achievement?mock=1')
  await page.mouse.click(2, 2)
  await expect(settings).toHaveAttribute('data-state', 'open')
  await settings.locator('#game-path').fill('D:/Capture/Game.exe')
  await settings.locator('#game-path').blur()
  await settings.getByTestId('capture-start').click()
  await expect(page.locator('.w-message')).toContainText('此操作需要桌面客户端')
  await expect(settings.locator('#game-path')).toHaveValue('D:/Capture/Game.exe')
  await expect(settings.getByTestId('capture-start')).toBeEnabled()
})

test('missing game configuration shows a message in capture', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 420 })
  await page.goto('/achievement?mock=1')
  await openCapture(page)
  await page.getByTestId('capture-dialog').locator('#game-path').fill('')
  await page.getByTestId('capture-dialog').locator('#game-path').blur()
  await expect(page.getByTestId('game-settings-dialog')).toHaveCount(0)
  await page.getByTestId('capture-start').click()
  await expect(page.getByTestId('game-settings-dialog')).toHaveCount(0)
  await expect(page.getByTestId('capture-dialog')).toHaveAttribute('data-state', 'open')
  await expect(page.locator('.w-message')).toContainText('请选择 Wuthering Waves.exe')
  await expect(page).toHaveURL('/achievement?mock=1')
})
