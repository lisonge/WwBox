import { selectValue, openGameSettings } from './select-helpers.ts'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    sessionStorage.setItem(
      'wuwa-desktop-preview-settings',
      JSON.stringify({ gamePath: 'C:/Preview/Game.exe', language: 'zh-CN' }),
    ),
  )
})

test('browser route redirects to achievements and preferences remain available', async ({
  page,
}) => {
  await page.goto('/achievement/export')
  await expect(page).toHaveURL('/achievement')
  await expect(page.getByTestId('capture-open')).toHaveCount(0)
  await selectValue(page, page.locator('.w-language-switch'), 'en')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('game settings show the detected channel and only the path is editable', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const card = page.getByTestId('game-settings-card')
  await expect(card.getByTestId('game-channel')).toHaveText('WeGame')
  await expect(card.locator('input')).toHaveCount(1)
  await expect(card.locator('.w-select')).toHaveCount(0)
  await card.locator('#game-path').fill('D:/Other/Game.exe')
  await card.locator('#game-path').blur()
  await expect(card.getByTestId('game-channel')).toHaveText('未识别')
  await card.getByTestId('打开系统文件选择器').click()
  await expect(card.getByTestId('game-channel')).toHaveText('WeGame')
})

test('desktop zoom follows host changes and remains visible across adjustments', async ({
  page,
}) => {
  await page.setViewportSize({ width: 580, height: 480 })
  await page.addInitScript(() => {
    let receive: (event: { data: unknown }) => void
    let zoom = 110
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      configurable: true,
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof receive) => {
            receive = callback
          },
          postMessage: ({
            id,
            method,
            params,
          }: {
            id: string
            method: string
            params?: { direction: string }
          }) => {
            let result: unknown = null
            if (method === 'settings.get') result = { gamePath: '', language: 'zh-CN' }
            if (method === 'state.get') result = { busy: false }
            if (method === 'zoom.get') result = zoom
            if (method === 'zoom.adjust') {
              zoom =
                params?.direction === 'reset' ? 100 : zoom + (params?.direction === 'in' ? 25 : -25)
              result = zoom
            }
            queueMicrotask(() => receive({ data: { id, result } }))
          },
        },
      },
    })
    window.addEventListener('test-host-zoom', () => {
      zoom = 150
      receive({ data: { event: 'zoom', data: zoom } })
    })
  })
  await page.goto('/settings')
  const panel = page.getByTestId('desktop-zoom')
  await expect(panel).toContainText('110%')
  await page.evaluate(() => window.dispatchEvent(new Event('test-host-zoom')))
  await expect(panel).toContainText('150%')
  await page.getByTestId('zoom-in').click()
  await expect(panel).toContainText('175%')
  await page.getByTestId('zoom-out').click()
  await expect(panel).toContainText('150%')
  const reset = panel.getByTestId('zoom-value')
  await reset.hover()
  await reset.click()
  await expect(panel).toContainText('100%')
})

test('action messages replace repeats and unmount after dismissal or timeout', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  await expect(page.locator('#game-path')).toBeEnabled()
  await page.locator('#game-path').fill('invalid')
  await page.locator('#game-path').focus()
  await page.locator('#game-path').blur()
  await expect(page.locator('.w-message')).toContainText('.exe')
  await page.locator('#game-path').focus()
  await page.locator('#game-path').blur()
  await expect(page.locator('.w-message')).toHaveCount(1)
  await page.locator('.w-message-close').click()
  await expect(page.locator('.w-message-host')).toHaveCount(0)
  await page.locator('#game-path').focus()
  await page.locator('#game-path').blur()
  await expect(page.locator('.w-message')).toBeVisible()
  await expect(page.locator('.w-message-host')).toHaveCount(0, { timeout: 8000 })
})

test('automatic path detection restores the game and its channel', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const path = page.locator('#game-path')
  const channel = page.getByTestId('game-channel')
  await expect(channel).toHaveText('WeGame')
  const initial = await path.inputValue()
  await path.fill('')
  await path.blur()
  await expect(channel).toHaveCount(0)
  await page.getByTestId('自动检测游戏安装路径').click()
  await expect(path).toHaveValue(initial)
  await expect(channel).toHaveText('WeGame')
  await page.getByTestId('自动检测游戏安装路径').click()
  await expect(channel).toHaveText('WeGame')
})
