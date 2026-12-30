import { expect, test } from '@playwright/test'
import setup from '../src-tauri/tauri.conf.json' with { type: 'json' }

const minimum = Number(setup.bundle.windows.minimumWebview2Version.split('.')[0])
const chrome = (version: number) =>
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`
const safari = (version: string) =>
  `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`

for (const [name, userAgent, outdated] of [
  ['old Chromium', chrome(minimum - 1), true],
  ['supported Chromium', chrome(minimum), false],
  ['old Edge', chrome(minimum - 1) + ` Edg/${minimum - 1}.0.0.0`, true],
  ['supported Edge', chrome(minimum) + ` Edg/${minimum}.0.0.0`, false],
  ['old Firefox', 'Mozilla/5.0 Gecko/20100101 Firefox/132.0', true],
  ['supported Firefox', 'Mozilla/5.0 Gecko/20100101 Firefox/133.0', false],
  ['old Safari', safari('18.0'), true],
  ['supported Safari', safari('18.1'), false],
  ['later Safari minor', safari('18.10'), false],
  [
    'old iOS Chrome',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 CriOS/150.0.0.0 Mobile/15E148 Safari/604.1',
    true,
  ],
  [
    'supported iOS',
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
    false,
  ],
  ['Internet Explorer', 'Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko', true],
  ['unknown browser', 'UnknownBrowser/1.0', false],
] as const) {
  test(`${name}: version warning works without the application`, async ({ page }) => {
    await page.addInitScript((ua) => {
      Object.defineProperty(navigator, 'userAgent', { value: ua })
    }, userAgent)
    await page.route('**/src/main.tsx', (route) => route.abort())
    await page.goto('/achievement')
    const notice = page.locator('.browser-compatibility-notice')
    await expect(notice).toHaveCount(outdated ? 1 : 0)
    if (outdated) {
      await expect(page.locator('body > dialog.browser-compatibility-notice:modal')).toBeVisible()
      await expect(notice).toContainText('浏览器版本过低')
      await notice.locator('button').click()
      await expect(notice).toHaveCount(0)
      await page.reload()
      await expect(notice).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(notice).toHaveCount(0)
    }
  })
}

test('the warning uses the saved language and does not block app startup', async ({ page }) => {
  await page.addInitScript(
    (ua) => {
      Object.defineProperty(navigator, 'userAgent', { value: ua })
      localStorage.setItem('wwbox-language', 'en')
    },
    chrome(minimum - 1),
  )
  await page.goto('/browser-compatibility-test')
  await expect(page.locator('.browser-compatibility-notice')).toContainText(
    'Your browser is outdated',
  )
  await expect(page.locator('#root')).toContainText('Page not found')
  await page.locator('.browser-compatibility-notice button').click()
  await expect(page.locator('#root')).toContainText('Page not found')
})

test('without dialog API the body div can be dismissed by button and Escape', async ({ page }) => {
  await page.addInitScript(
    (ua) => {
      Object.defineProperty(navigator, 'userAgent', { value: ua })
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined })
    },
    chrome(minimum - 1),
  )
  await page.route('**/src/main.tsx', (route) => route.abort())
  await page.goto('/achievement')
  const notice = page.locator('body > div.browser-compatibility-notice')
  await expect(notice).toBeVisible()
  await expect(page.locator('dialog.browser-compatibility-notice')).toHaveCount(0)
  await notice.locator('button').click()
  await expect(notice).toHaveCount(0)
  await page.reload()
  await expect(notice).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(notice).toHaveCount(0)
})

for (const [savedLanguage, language, title] of [
  ['zh-TW', 'zh-CN', '浏览器版本过低'],
  ['ja', 'en', 'Your browser is outdated'],
  ['fr', 'en', 'Your browser is outdated'],
] as const) {
  test(`the two-language notice maps ${savedLanguage} to ${language}`, async ({ page }) => {
    await page.addInitScript(
      ({ ua, saved }) => {
        Object.defineProperty(navigator, 'userAgent', { value: ua })
        localStorage.setItem('wwbox-language', saved)
      },
      { ua: chrome(minimum - 1), saved: savedLanguage },
    )
    await page.route('**/src/main.tsx', (route) => route.abort())
    await page.goto('/achievement')
    const notice = page.locator('.browser-compatibility-notice')
    await expect(notice).toHaveAttribute('lang', language)
    await expect(notice).toContainText(title)
    await expect(notice.locator('a')).toHaveText(
      language === 'zh-CN' ? '下载最新Chrome' : 'Download the latest Chrome',
    )
    await expect(notice.locator('a')).toHaveAttribute('target', '_blank')
    await expect(notice.locator('a')).toHaveAttribute(
      'href',
      language === 'zh-CN' ? 'https://www.google.cn/chrome/' : 'https://www.google.com/chrome/',
    )
  })
}

test('desktop WebView2 does not show the browser warning', async ({ page }) => {
  await page.addInitScript(
    (ua) => {
      Object.defineProperty(navigator, 'userAgent', { value: ua })
      Object.defineProperty(window, '__WUWA_TEST_HOST__', { value: { webview: {} } })
    },
    chrome(minimum - 1),
  )
  await page.route('**/src/main.tsx', (route) => route.abort())
  await page.goto('/achievement/export')
  await expect(page.locator('.browser-compatibility-notice')).toHaveCount(0)
})

test('the dev query forces the warning on a supported browser and remains dismissible', async ({
  page,
}) => {
  await page.addInitScript((ua) => {
    Object.defineProperty(navigator, 'userAgent', { value: ua })
  }, chrome(minimum))
  await page.route('**/src/main.tsx', (route) => route.abort())
  await page.goto('/achievement?devBrowserCompatibility=1')
  const notice = page.locator('body > dialog.browser-compatibility-notice')
  await expect(notice).toBeVisible()
  await notice.locator('button').click()
  await expect(notice).toHaveCount(0)
  await page.goto('/achievement?devBrowserCompatibility=0')
  await expect(notice).toHaveCount(0)
})
