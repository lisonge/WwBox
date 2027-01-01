import { openCapture, revealToolbarActions, openGameSettings } from './select-helpers.ts'
import { expect, test } from '@playwright/test'

test('settings are expanded and global decoration survives navigation', async ({
  page,
}, testInfo) => {
  await page.goto('/settings?mock=1')
  await expect(page.getByTestId('game-settings-card')).toBeVisible()
  await expect(page.locator('#game-path')).toBeVisible()
  await expect(page.getByTestId('theme-options')).toBeVisible()
  await expect(page.getByTestId('zoom-in')).toBeVisible()
  await expect(page.getByTestId('zoom-value')).toBeEnabled()
  await expect(page.getByTestId('zoom-value')).toHaveCSS('opacity', '1')
  await expect(page.locator('.home-butterflies')).toHaveCount(1)
  await expect(page.locator('.home-butterflies')).toHaveCSS('position', 'fixed')
  await expect(page.getByTestId('app-nav-achievements').locator('svg')).toHaveAttribute(
    'data-icon',
    'achievement-tab',
  )
  await expect(page.getByTestId('app-nav-settings').locator('svg')).toHaveAttribute(
    'data-icon',
    'settings',
  )
  await page
    .locator('.home-butterflies')
    .evaluate((element) => element.setAttribute('data-instance', 'original'))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.getByTestId('theme-dark').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByTestId('theme-auto').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByTestId('zoom-in').click()
  await expect(page.getByTestId('zoom-value')).toHaveText('110%')
  await page.getByTestId('zoom-value').click()
  await expect(page.getByTestId('zoom-value')).toHaveText('100%')
  await page.screenshot({ path: testInfo.outputPath('settings-dark.png') })
  await page.getByTestId('theme-light').click()
  await expect(page.getByTestId('theme-light')).toHaveAttribute('data-selected', 'true')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.screenshot({ path: testInfo.outputPath('settings-light.png') })
  await openCapture(page)
  await expect(page).toHaveURL('/achievement?mock=1')
  await expect(page.getByTestId('capture-start')).toBeVisible()
  await expect(page.locator('#game-path')).toBeVisible()
  await expect(page.locator('.home-butterflies')).toHaveCount(1)
  await expect(page.locator('.home-butterflies')).toHaveAttribute('data-instance', 'original')
  await page.screenshot({ path: testInfo.outputPath('export.png') })
})

test('game settings persist across capture and settings pages', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const path = page.locator('#game-path')
  await expect(path).toBeEnabled()
  await expect(page.getByTestId('save-game-settings')).toHaveCount(0)
  await expect(page.getByTestId('自动检测游戏安装路径')).toHaveText('')
  await path.fill('D:/Saved/Game.exe')
  await path.blur()
  await expect(page.getByTestId('game-channel')).toHaveText('未识别')
  await openCapture(page)
  await expect(page.locator('#game-path')).toHaveValue('D:/Saved/Game.exe')
  await expect(page.getByTestId('capture-start')).toBeEnabled()
  await revealToolbarActions(page)
  await openGameSettings(page)
  await expect(path).toBeEnabled()
  await expect(path).toHaveValue('D:/Saved/Game.exe')
  await expect(page.getByTestId('theme-dark')).toBeEnabled()
  await page.getByTestId('app-nav-home').click()
  await expect(page).toHaveURL('/?mock=1')
  await openCapture(page)
  await expect(path).toHaveValue('D:/Saved/Game.exe')
  await expect(page.getByTestId('capture-start')).toBeEnabled()
})

test('browser settings hide native features without starting a desktop session', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  await page.goto('/settings')
  await expect(page.getByTestId('theme-options')).toBeVisible()
  for (const selector of [
    '#game-path',
    '[data-testid="desktop-zoom"]',
    '[data-testid="desktop-check-update"]',
    '[data-testid="frontend-update"]',
  ]) {
    await expect(page.locator(selector)).toHaveCount(0)
  }
  await expect(page.getByText('应用版本', { exact: true })).toHaveCount(0)
  await expect(page.getByTestId('desktop-website')).toBeVisible()
  await page.getByTestId('theme-dark').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(requests.some((url) => url.includes('/src/platform/browser/host.ts'))).toBe(false)
  expect(
    await page.evaluate(() => sessionStorage.getItem('wuwa-desktop-preview-settings')),
  ).toBeNull()
})

test('failed saves retain drafts and capture events continue while another page is open', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let listener: (event: { data: unknown }) => void
    let settings = { gamePath: 'C:/Original/Game.exe', language: 'zh-CN' }
    let state = { busy: false }
    window.addEventListener('test-capture', () => {
      state = { busy: !state.busy }
      listener({ data: { event: 'state', data: state } })
    })
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof listener) => {
            listener = callback
          },
          postMessage(message: { id: string; method: string; params: typeof settings }) {
            const methods = JSON.parse(sessionStorage.getItem('calls') ?? '[]') as string[]
            sessionStorage.setItem('calls', JSON.stringify([...methods, message.method]))
            let result: unknown = null
            let error: string | undefined
            if (message.method === 'settings.get') result = settings
            if (message.method === 'state.get') result = state
            if (message.method === 'zoom.get') result = 100
            if (message.method === 'update.check') result = { status: 'checked', release: null }
            if (message.method === 'game.channel') result = 'official'
            if (message.method === 'settings.save') {
              if (!sessionStorage.getItem('allow-save')) error = 'Save rejected'
              else {
                const { gamePath } = message.params
                result = settings = {
                  ...settings,
                  ...message.params,
                  gamePath:
                    gamePath === 'D:/Kuro/launcher.exe' ? 'F:/Games/Wuthering Waves.exe' : gamePath,
                }
              }
            }
            queueMicrotask(() => listener({ data: { id: message.id, result, error } }))
          },
        },
      },
    })
  })
  await page.goto('/settings')
  await openGameSettings(page)
  await expect(page.locator('#game-path')).toBeEnabled()
  await page.evaluate(() => sessionStorage.setItem('calls', '[]'))
  await page.locator('#game-path').fill('D:/Draft/Game.exe')
  await page.locator('#game-path').blur()
  await expect(page.locator('.w-message[data-type=error]')).toContainText('Save rejected')
  await page.getByTestId('app-nav-home').click()
  await page.getByTestId('app-nav-settings').click()
  await expect(page.getByTestId('game-settings-card')).toBeVisible()
  await expect(page.locator('#game-path')).toHaveValue('D:/Draft/Game.exe')
  await page.evaluate(() => sessionStorage.setItem('allow-save', '1'))
  await page.locator('#game-path').focus()
  await page.locator('#game-path').blur()
  await expect
    .poll(() =>
      page.evaluate(
        async (path) => (await import(path)).useDesktopStore.getState().savedGamePath,
        '/src/stores/desktop.ts',
      ),
    )
    .toBe(await page.locator('#game-path').inputValue())
  await page.locator('#game-path').fill('"D:/Kuro/launcher.exe"')
  await page.locator('#game-path').blur()
  await expect(page.locator('#game-path')).toHaveValue('F:/Games/Wuthering Waves.exe')
  await expect(page.getByTestId('game-channel')).toHaveText('官服')
  await page.getByTestId('app-nav-home').click()
  await page.evaluate(() => window.dispatchEvent(new Event('test-capture')))
  await openCapture(page)
  await expect(page.getByTestId('capture-start')).toBeDisabled()
  await expect(page.locator('#game-path')).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event('test-capture')))
  await expect(page.getByTestId('capture-start')).toBeEnabled()
})
