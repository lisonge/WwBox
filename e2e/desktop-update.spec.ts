import { openCapture, revealToolbarActions } from './select-helpers.ts'
import { expect, test, type Page } from '@playwright/test'
import type { UpdateAvailability, UpdateCheck, UpdateDownload } from '#src/platform/bridge.ts'
import nativeConfig from '#root/src-tauri/tauri.conf.json' with { type: 'json' }

const available: UpdateAvailability = {
  status: 'checked',
  release: {
    version: 'v0.1.3',
    notes: 'Release notes for v0.1.3',
  },
}

async function openDesktop(page: Page) {
  await page.addInitScript(() => {
    let listener: (event: { data: unknown }) => void
    Object.defineProperty(window, '__WUWA_SETTINGS__', {
      value: { gamePath: '', language: 'zh-CN', theme: 'auto' },
    })
    window.addEventListener('test-update-message', (event) =>
      listener({ data: (event as CustomEvent).detail }),
    )
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      configurable: true,
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof listener) => {
            listener = callback
          },
          postMessage: (message: { id: string; method: string; params?: unknown }) => {
            if (message.method.startsWith('update.')) {
              const key = `test-${message.method}`
              const calls = JSON.parse(sessionStorage.getItem(key) ?? '[]') as unknown[]
              sessionStorage.setItem(key, JSON.stringify([...calls, message]))
              if (message.method === 'update.check') return
            }
            const result =
              message.method === 'state.get'
                ? { busy: false }
                : message.method === 'game.detectAll'
                  ? []
                  : null
            queueMicrotask(() => listener({ data: { id: message.id, result } }))
          },
        },
      },
    })
  })
  await page.goto('/settings')
}

type Call = { id: string; params?: { version: string; attemptId: string } }
const calls = (page: Page, method: string): Promise<Call[]> =>
  page.evaluate((key) => JSON.parse(sessionStorage.getItem(`test-update.${key}`) ?? '[]'), method)
const emit = (page: Page, message: unknown) =>
  page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('test-update-message', { detail }))
  }, message)
const checkButton = (page: Page) => page.getByTestId('desktop-check-update')
const dialog = (page: Page) => page.getByTestId('desktop-update-details')

test('desktop automatic language uses the native system language', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__WUWA_HOST__', { value: { systemLanguage: 'zh-TW' } })
  })
  await openDesktop(page)
  await page.evaluate(async () => {
    const path = '/src/stores/preferences.ts'
    const { usePreferencesStore } = await import(path)
    usePreferencesStore.getState().setLanguage('auto')
  })
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-TW')
})

test('UI and store respect the host restriction on launching installers', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__WUWA_HOST__', { value: { nativeInstallAllowed: false } })
  })
  await openDesktop(page)
  await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
  await emit(page, { id: (await calls(page, 'check'))[0].id, result: available })
  await expect(dialog(page)).toContainText('请单独运行正式安装包')
  await dialog(page).getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(1)
  await emit(page, {
    event: 'updateDownload',
    data: {
      attemptId: (await calls(page, 'download'))[0].params!.attemptId,
      status: 'ready',
      received: 100,
    },
  })
  await expect(dialog(page).getByTestId('desktop-update-action')).toBeDisabled()
  await page.evaluate(async () => {
    const path = '/src/stores/updates/desktop.ts'
    const { useDesktopUpdateStore } = await import(path)
    await useDesktopUpdateStore.getState().restart()
  })
  expect(await calls(page, 'restart')).toHaveLength(0)
})

test('settings show the active frontend version and explain unavailable updates', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__WUWA_HOST__', {
      value: {
        nativeVersion: 'v1.0.0',
        frontendVersion: 'ui-2026.12.10',
        updatesConfigured: false,
      },
    })
  })
  await openDesktop(page)
  await expect(page.getByTestId('frontend-version')).toHaveText('ui-2026.12.10')
  await page.getByTestId('frontend-check-update').click()
  await expect(page.getByText('此构建不支持此更新操作')).toBeVisible()
})

test('release notes follow language changes without losing download progress', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__WUWA_HOST__', { value: { nativeVersion: '0.3.1' } })
  })
  await openDesktop(page)
  await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
  await emit(page, {
    id: (await calls(page, 'check'))[0].id,
    result: {
      ...available,
      release: {
        version: '0.3.4',
        notes: { 'zh-CN': '中文更新说明', en: 'English release notes' },
        history: [
          { version: '0.3.3', notes: { 'zh-CN': '地图更新', en: 'Map update' } },
          { version: '0.3.2', notes: { 'zh-CN': '路线优化', en: 'Route improvements' } },
        ],
      },
    },
  })
  const entries = dialog(page).getByTestId('desktop-update-entry')
  const chinese = ['v0.3.4中文更新说明', 'v0.3.3地图更新', 'v0.3.2路线优化']
  const english = ['v0.3.4English release notes', 'v0.3.3Map update', 'v0.3.2Route improvements']
  await expect(dialog(page)).toContainText('0.3.1 → 0.3.4')
  await expect(entries).toHaveText(chinese)
  await dialog(page).getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(1)
  const attemptId = (await calls(page, 'download'))[0].params!.attemptId
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId, status: 'downloading', received: 2_500_000, total: 5_000_000 },
  })
  for (const language of ['en', 'ja', 'zh-CN']) {
    await page.evaluate(async (language) => {
      const modulePath = '/src/stores/preferences.ts'
      const { usePreferencesStore } = await import(modulePath)
      await usePreferencesStore.getState().setLanguage(language)
    }, language)
    await expect(entries).toHaveText(language === 'zh-CN' ? chinese : english)
    await expect(page.getByTestId('desktop-update-progress')).toContainText('50%')
  }
  expect(await calls(page, 'check')).toHaveLength(1)
  expect(await calls(page, 'download')).toHaveLength(1)
})

test('update dialog can be hidden while downloading and reopened from the version icon', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, '__WUWA_HOST__', {
      value: { capabilities: { 'native.update.defer': 1 } },
    })
  })
  await openDesktop(page)
  const check = checkButton(page)
  await expect(check).toHaveText('')
  await expect(check).toHaveCSS('width', '32px')
  await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
  await emit(page, { id: (await calls(page, 'check'))[0].id, result: available })
  const update = dialog(page)
  await expect(update).toBeVisible()
  expect(await update.evaluate((element) => element.matches('dialog:modal'))).toBe(true)
  await expect(update).toContainText(`${nativeConfig.version} → v0.1.3`)
  await expect(update).toContainText('Release notes for v0.1.3')
  await expect(update.getByTestId('desktop-update-size')).toHaveCount(0)
  await update.screenshot({ path: testInfo.outputPath('update-available.png') })
  await page.getByTestId('desktop-update-close').click()
  await expect(update).toBeHidden()
  expect(await calls(page, 'defer')).toHaveLength(0)
  await check.click()
  await update.getByText('稍后', { exact: true }).click()
  await expect(update).toBeHidden()
  await expect
    .poll(async () => (await calls(page, 'defer')).map((call) => call.params))
    .toEqual([{ version: 'v0.1.3' }])
  await expect(page.getByTestId('desktop-update-available')).toBeVisible()
  await check.click()
  await expect(update).toBeVisible()
  expect(await calls(page, 'check')).toHaveLength(1)
  const action = update.getByTestId('desktop-update-action')
  await action.click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(1)
  const first = (await calls(page, 'download'))[0].params!
  expect(first).toEqual({ version: 'v0.1.3', attemptId: expect.any(String) })
  const sendProgress = (data: UpdateDownload) => emit(page, { event: 'updateDownload', data })
  await sendProgress({
    attemptId: first.attemptId,
    status: 'downloading',
    received: 2_500_000,
    total: 5_000_000,
  })
  await expect(update.getByTestId('desktop-update-progress')).toContainText('50% · 2.5 / 5.0 MB')
  await update.screenshot({ path: testInfo.outputPath('update-downloading.png') })
  await page.getByTestId('desktop-update-close').click()
  await expect(update).toBeHidden()
  expect(await calls(page, 'cancel')).toHaveLength(0)
  await check.click()
  await expect(update.getByTestId('desktop-update-progress')).toContainText('50%')
  await page.getByTestId('desktop-update-cancel').click()
  await expect.poll(async () => (await calls(page, 'cancel')).length).toBe(1)
  await sendProgress({ attemptId: first.attemptId, status: 'cancelled', received: 0 })
  await expect(update).toBeHidden()
  await check.click()
  await action.click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(2)
  const retry = (await calls(page, 'download'))[1].params!
  await page.keyboard.press('Escape')
  await expect(update).toBeHidden()
  await sendProgress({ attemptId: retry.attemptId, status: 'ready', received: 5_000_000 })
  await expect(update).toBeHidden()
  await check.click()
  await expect(action).toHaveText('重启')
  await expect(update).toContainText('下载完成，重启后应用更新')
  await update.screenshot({ path: testInfo.outputPath('update-ready.png') })
  await action.click()
  await expect
    .poll(async () => (await calls(page, 'restart'))[0]?.params)
    .toEqual({ version: 'v0.1.3' })
})
test('failed downloads allow retry and ignore stale download events', async ({ page }) => {
  await openDesktop(page)
  await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
  await emit(page, { id: (await calls(page, 'check'))[0].id, result: available })
  await dialog(page).getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(1)
  await emit(page, {
    event: 'updateDownload',
    data: {
      attemptId: (await calls(page, 'download'))[0].params!.attemptId,
      status: 'failed',
      failure: 'downloadFailed',
      received: 0,
    },
  })
  await expect(dialog(page).getByTestId('desktop-update-action')).toBeEnabled()
  await expect(dialog(page).getByTestId('desktop-update-action')).toHaveText('重试下载')
  await expect(page.locator('.w-message[data-type="error"]')).toHaveText('下载更新失败，请重试')
  await dialog(page).getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(2)
  const [first, retry] = await calls(page, 'download')
  expect(retry.params!.attemptId).not.toBe(first.params!.attemptId)
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId: first.params!.attemptId, status: 'ready', received: 5_000_000 },
  })
  await expect(dialog(page).getByTestId('desktop-update-cancel')).toBeVisible()
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId: retry.params!.attemptId, status: 'ready', received: 5_000_000 },
  })
  await expect(dialog(page).getByTestId('desktop-update-action')).toHaveText('重启')
})

test('manual checks share the startup request and distinguish update check failures', async ({
  page,
}) => {
  await openDesktop(page)
  await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
  const check = checkButton(page)
  await check.click()
  await expect(check).toBeDisabled()
  const refresh = check.locator('[data-icon="refresh-cw"]')
  await expect(refresh).toHaveClass(/animate-spin/)
  const initial = await calls(page, 'check')
  expect(initial).toHaveLength(1)
  await emit(page, { id: initial[0].id, result: { ...available, release: null } })
  await expect(page.locator('.w-message[data-type="info"]')).toContainText('已是最新版本')
  await expect(refresh).not.toHaveClass(/animate-spin/)
  await page.locator('.w-message-close').click()
  await expect(page.locator('.w-message')).toHaveCount(0)
  const failures: [UpdateCheck, string][] = [
    [{ status: 'manifestMissing' }, '未找到更新清单 manifest.json（HTTP 404）'],
    [{ status: 'networkError' }, '无法连接到更新服务器，请检查网络连接'],
    [{ status: 'checkTimeout' }, '检查更新超时，请稍后重试'],
    [{ status: 'invalidManifest' }, '更新清单无效，暂时无法检查更新'],
    [{ status: 'httpError', httpStatus: 503 }, '更新服务器返回 HTTP 503'],
  ]
  for (const [index, [result, message]] of failures.entries()) {
    await check.click()
    await expect.poll(async () => (await calls(page, 'check')).length).toBe(index + 2)
    await emit(page, { id: (await calls(page, 'check'))[index + 1].id, result })
    await expect(page.locator('.w-message[data-type="error"]')).toHaveText(message)
    await page.locator('.w-message-close').click()
    await expect(page.locator('.w-message')).toHaveCount(0)
  }
  await expect(dialog(page)).toHaveCount(0)
})

const silentResults: UpdateCheck[] = [
  { ...available, release: null },
  { status: 'networkError' },
  { status: 'manifestMissing' },
]
for (const result of silentResults) {
  test(`startup stays silent when update check returns ${result.status}`, async ({ page }) => {
    await openDesktop(page)
    await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
    await emit(page, { id: (await calls(page, 'check'))[0].id, result })
    await openCapture(page)
    await expect(page.getByTestId('capture-start')).toBeEnabled()
    await revealToolbarActions(page)
    await expect(checkButton(page)).toBeEnabled()
    await expect(page.locator('.w-message')).toHaveCount(0)
    await expect(dialog(page)).toHaveCount(0)
  })
}

test('unknown download size shows only received bytes and resets on retry', async ({ page }) => {
  await openDesktop(page)
  await expect.poll(async () => (await calls(page, 'check')).length).toBe(1)
  await emit(page, { id: (await calls(page, 'check'))[0].id, result: available })
  const update = dialog(page)
  await expect(update.getByTestId('desktop-update-status')).toHaveCount(0)
  await update.getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(1)
  const first = (await calls(page, 'download'))[0].params!.attemptId
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId: first, status: 'downloading', received: 2_500_000 },
  })
  await expect(update.getByTestId('desktop-update-progress')).toHaveText('已下载 2.5 MB')
  await expect(update.getByTestId('desktop-update-progress-bar')).toHaveCount(0)
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId: first, status: 'failed', failure: 'downloadFailed', received: 0 },
  })
  await update.getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(2)
  await expect(update.getByTestId('desktop-update-progress')).toHaveText('已下载 0.0 MB')
  const retry = (await calls(page, 'download'))[1].params!.attemptId
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId: retry, status: 'downloading', received: 2_500_000, total: 5_000_000 },
  })
  await expect(update.getByTestId('desktop-update-progress')).toContainText('50% · 2.5 / 5.0 MB')
  await expect(update.getByTestId('desktop-update-progress-bar')).toBeVisible()
  await update.getByTestId('desktop-update-cancel').click()
  await emit(page, {
    event: 'updateDownload',
    data: { attemptId: retry, status: 'cancelled', received: 0 },
  })
  await checkButton(page).click()
  await update.getByTestId('desktop-update-action').click()
  await expect.poll(async () => (await calls(page, 'download')).length).toBe(3)
  await expect(update.getByTestId('desktop-update-progress')).toHaveText('已下载 0.0 MB')
  await expect(update.getByTestId('desktop-update-progress-bar')).toHaveCount(0)
})
