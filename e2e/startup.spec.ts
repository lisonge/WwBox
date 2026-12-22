import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { expect, test } from '@playwright/test'
import { revealToolbarActions, selectValue } from './select-helpers.ts'

for (const path of ['/achievements', '/settings'])
  test(`shows the saved theme and waits for the real toolbar on ${path}`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('wwbox-theme', 'dark'))
    const isRouteModule = (url: URL) =>
      url.pathname ===
      (path === '/achievements' ? '/src/app/AchievementsPage.tsx' : '/src/app/SettingsPage.tsx')
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(isRouteModule, async (route) => {
      await gate
      await route.continue()
    })
    const moduleRequested = page.waitForRequest((request) => isRouteModule(new URL(request.url())))
    try {
      await page.goto(path, { waitUntil: 'commit' })
      await moduleRequested
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      await expect(page.getByTestId('theme-options')).toHaveCount(0)
      await expect(page.locator('.w-language-switch')).toHaveCount(0)
    } finally {
      release()
    }
    const toolbar = page.getByTestId('app-content')
    await revealToolbarActions(page)
    await expect(toolbar.getByTestId('theme-dark')).toBeEnabled()
    await selectValue(page, toolbar.locator('.w-language-switch'), 'ja')
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  })

test('the inline script applies the saved background before the entry module runs', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('wwbox-theme', 'dark'))
  await page.route(
    (url) => url.pathname === '/src/main.tsx',
    (route) => route.abort(),
  )
  await page.goto('/achievements')
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(root).toHaveCSS('background-color', 'rgb(17, 21, 33)')
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#111521')
})

test('the catalog is read from IndexedDB until its version changes', async ({ page }) => {
  let requests = 0
  await page.route(catalogMetadata.url, (route) => {
    requests++
    return route.continue()
  })
  await page.goto('/achievements')
  const list = page.getByTestId('成就列表')
  await expect(list).toHaveAttribute('data-count', '1414')
  const firstCard = list.locator('.achievement-card').first()
  await expect(firstCard.locator('.status')).toHaveCount(0)
  await expect(firstCard.locator('.row-progress')).toHaveCount(0)

  // Wait for the best-effort write before reloading with the request blocked.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<{ version: string; format: number; hasArchiveFields: boolean } | null>(
            (resolve, reject) => {
              const open = indexedDB.open('wwbox-achievements')
              open.onerror = () => reject(open.error)
              open.onsuccess = () => {
                const db = open.result
                const request = db.transaction('exports').objectStore('exports').get('catalog')
                request.onsuccess = () => {
                  const cached = request.result
                  resolve(
                    cached
                      ? {
                          version: cached.version,
                          format: cached.format,
                          hasArchiveFields: 'schemaVersion' in cached.data || 'uid' in cached.data,
                        }
                      : null,
                  )
                }
                request.onerror = () => reject(request.error)
                db.close()
              }
            },
          ),
      ),
    )
    .toEqual({
      version: expect.stringMatching(/^[a-f0-9]{64}$/),
      format: 2,
      hasArchiveFields: false,
    })
  await page.route(catalogMetadata.url, (route) => {
    requests++
    return route.abort()
  })
  await page.reload()
  await expect(list).toHaveAttribute('data-count', '1414')
  expect(requests).toBe(1)

  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('wwbox-achievements')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('exports', 'readwrite')
          const meta = tx.objectStore('exports')
          const request = meta.get('catalog')
          request.onsuccess = () => meta.put({ ...request.result, version: 'old' }, 'catalog')
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          db.close()
        }
      }),
  )
  await page.unroute(catalogMetadata.url)
  const refreshed = page.waitForResponse(catalogMetadata.url)
  await page.reload()
  expect((await refreshed).ok()).toBe(true)
  await expect(list).toHaveAttribute('data-count', '1414')
})

test('injected desktop settings render immediately while business state is pending', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('wwbox-language', 'zh-CN')
    localStorage.setItem('wwbox-theme', 'light')
    Object.assign(window, {
      __WUWA_SETTINGS__: {
        language: 'ja',
        theme: 'dark',
        gamePath: 'D:/Game.exe',
      },
    })
    let listener: (event: { data: unknown }) => void
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      configurable: true,
      value: {
        webview: {
          addEventListener(_: string, callback: typeof listener) {
            listener = callback
          },
          postMessage(message: { id: string; method: string }) {
            if (message.method === 'settings.get')
              sessionStorage.setItem('settings-requested', 'true')
            if (message.method === 'state.get') return
            queueMicrotask(() => listener({ data: { id: message.id, result: null } }))
          },
        },
      },
    })
  })
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('#game-path')).toHaveValue('D:/Game.exe')
  await revealToolbarActions(page)
  await expect(page.locator('#game-path')).toHaveValue('D:/Game.exe')
  await expect(page.locator('.w-language-switch')).toBeEnabled()
  await expect(page.locator('#game-path')).toBeDisabled()
  await expect(page.locator('.desktop-card')).toHaveCount(0)
  await expect(page.locator('.desktop-history')).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('settings-requested'))).toBeNull()
})
