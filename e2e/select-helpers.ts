import { expect, type Locator, type Page } from '@playwright/test'

export async function openGameSettings(page: Page) {
  if (!(await page.getByTestId('game-settings-card').isVisible())) await revealToolbarActions(page)
  await expect(page.getByTestId('game-settings-card')).toBeVisible()
}

export async function revealToolbarActions(page: Page) {
  if (await page.getByTestId('capture-dialog').isVisible()) {
    await page.getByTestId('close-capture').click()
    await expect(page.getByTestId('capture-dialog')).toHaveCount(0)
  }
  if (new URL(page.url()).pathname !== '/settings')
    await page.getByTestId('app-nav-settings').click()
  await expect(page.getByTestId('theme-options')).toBeVisible()
}

export async function openCapture(page: Page) {
  if (await page.locator('[data-testid="capture-dialog"][data-state="open"]').isVisible()) return
  if (new URL(page.url()).pathname !== '/achievement')
    await page.getByTestId('app-nav-achievements').click()
  await page.getByTestId('capture-open').click()
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
}

export async function revealArchiveActions(page: Page) {
  const more = page.getByTestId('档案更多操作')
  await expect(page.locator('.archive-actions button').first()).toBeEnabled()
  if ((await more.isVisible()) && (await more.getAttribute('data-expanded')) !== 'true')
    await more.click()
  await expect(page.getByTestId('share-achievements')).toBeVisible()
}

export async function selectValue(page: Page, trigger: Locator, value: string) {
  const originalPath = new URL(page.url()).pathname
  const originalNavigation = originalPath.startsWith('/achievement')
    ? 'app-nav-achievements'
    : originalPath === '/'
      ? 'app-nav-home'
      : 'app-nav-settings'
  const preference = /language|theme-switch|theme-options/.test(trigger.toString())
  const navigate = preference && originalPath !== '/settings'
  if (navigate) await revealToolbarActions(page)
  if (/theme-options|theme-switch/.test(trigger.toString())) {
    await page.getByTestId(`theme-${value}`).click()
    if (navigate) await page.getByTestId(originalNavigation).click()
    return
  }
  await expect(trigger).toBeVisible()
  await trigger.click()
  await page.locator(`[popover]:popover-open .w-select-option[data-value="${value}"]`).click()
  await expect(page.locator('.w-select-popover')).toHaveCount(0)
  await expect(trigger).toHaveAttribute('data-expanded', 'false')
  if (navigate) await page.getByTestId(originalNavigation).click()
}
export async function expectOptions(page: Page, name: string, expected: number | string[]) {
  const trigger = page.getByTestId(name)
  await trigger.click()
  const options = page.locator('[popover]:popover-open .w-select-option')
  if (typeof expected === 'number') await expect(options).toHaveCount(expected)
  else await expect(options).toHaveText(expected)
  await trigger.press('Escape')
  await expect(page.locator('.w-select-popover')).toHaveCount(0)
}
