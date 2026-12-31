import { expect, test } from '@playwright/test'
import { selectValue } from './select-helpers.ts'
import { appLanguages } from '#src/i18n/resources.ts'
test('desktop settings override browser caches and preference writes exclude business drafts', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('wwbox-language', 'zh-CN')
    localStorage.setItem('wwbox-theme', 'light')
    let listener: (event: { data: unknown }) => void
    let settings = {
      gamePath: 'C:/Saved/Game.exe',
      language: 'en',
      theme: 'dark',
    }
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      configurable: true,
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof listener) => {
            listener = callback
          },
          postMessage(message: {
            id: string
            method: string
            params: { language: string; theme: string }
          }) {
            let result: unknown = null
            let error: string | undefined
            if (message.method === 'settings.get') result = settings
            if (message.method === 'state.get')
              result = { stage: 'ready', busy: false, error: null }
            if (message.method === 'preferences.save') {
              sessionStorage.setItem('preference-payload', JSON.stringify(message.params))
              if (sessionStorage.getItem('fail-preferences')) error = 'Save failed'
              else {
                settings = { ...settings, ...message.params }
                result = settings
              }
            }
            queueMicrotask(() => listener({ data: { id: message.id, result, error } }))
          },
        },
      },
    })
  })
  await page.goto('/settings')
  await expect(page.getByTestId('Game installation path')).toHaveValue('C:/Saved/Game.exe')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('preference-payload')))
    .toBeNull()
  await page.getByTestId('Game installation path').fill('D:/Unsaved/Game.exe')
  await selectValue(page, page.getByTestId('theme-options'), 'light')
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('preference-payload')))
    .toBe(JSON.stringify({ language: 'en', theme: 'light' }))
  await selectValue(page, page.locator('.w-language-switch'), 'zh-CN')
  await expect(page.getByTestId('游戏安装路径')).toHaveValue('D:/Unsaved/Game.exe')
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('preference-payload')))
    .toBe(JSON.stringify({ language: 'zh-CN', theme: 'light' }))
  expect(await page.evaluate(() => localStorage.getItem('wwbox-language'))).toBe('zh-CN')
  for (const language of appLanguages) {
    await selectValue(page, page.locator('.w-language-switch'), language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem('preference-payload')))
      .toBe(JSON.stringify({ language, theme: 'light' }))
    await expect(page.locator('#game-path')).toHaveValue('D:/Unsaved/Game.exe')
  }
  await page.evaluate(() => sessionStorage.setItem('fail-preferences', '1'))
  await selectValue(page, page.getByTestId('theme-options'), 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('.w-message')).toContainText('Save failed')
})

for (const [locale, resolved, label] of [
  ['zh-CN', 'zh-CN', '自动（简体中文）'],
  ['ar-SA', 'en', 'Auto (English)'],
]) {
  test(`automatic language defaults, resolves and persists for ${locale}`, async ({ page }) => {
    await page.addInitScript((locale) => {
      Object.defineProperty(navigator, 'languages', { value: [locale] })
    }, locale)
    await page.goto('/settings')
    const picker = page.locator('.w-language-switch')
    await expect(page.locator('html')).toHaveAttribute('lang', resolved)
    await expect(picker).toContainText(label)
    await picker.click()
    await expect(page.locator('[popover]:popover-open .w-select-option').first()).toHaveAttribute(
      'data-value',
      'auto',
    )
    await picker.press('Escape')
    await selectValue(page, picker, 'ja')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
    await selectValue(page, picker, 'auto')
    await expect(page.locator('html')).toHaveAttribute('lang', resolved)
    expect(await page.evaluate(() => localStorage.getItem('wwbox-language'))).toBe('auto')
    await page.reload()
    await expect(picker).toContainText(label)
    await expect(page.locator('html')).toHaveAttribute('lang', resolved)
  })
}
