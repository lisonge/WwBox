import { expect, test } from '@playwright/test'

test('incompatible frontend updates stay silent while native updates still appear', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__WUWA_TAURI__ = true
    window.__WUWA_SETTINGS__ = { gamePath: '', language: 'zh-CN', theme: 'auto' }
    window.__WUWA_HOST__ = {
      nativeVersion: '0.1.0',
      frontendVersion: '0.1.0',
      protocolMajor: 1,
      capabilities: {},
      updatesConfigured: true,
      nativeInstallAllowed: true,
      systemLanguage: 'zh-CN',
    }
  })
  await page.route('**/src/platform/tauri-host.ts*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      import { createMockHost } from '/src/platform/mock-host.ts';
      export async function createTauriHost(emit) {
        return {
          ...createMockHost(emit),
          hostInfo: async () => window.__WUWA_HOST__,
          frontendReady: async () => null,
          frontendCheck: async () => null,
          frontendStatus: async () => ({status: 'failed', code: 'nativeUpgradeRequired', currentVersion: '0.1.0'}),
          updateCheck: async () => ({status: 'checked', release: sessionStorage.getItem('native-offer') ? {
            version: '0.2.0', notes: 'Native release notes', size: 1000,
          } : null}),
        };
      }
    `,
    }),
  )
  await page.goto('/settings')
  await expect(page.getByTestId('desktop-export-logs')).toBeEnabled()
  const result = await page.evaluate(async () => {
    const frontendPath = '/src/stores/updates/frontend.ts'
    const nativePath = '/src/stores/updates/desktop.ts'
    const messagePath = '/src/stores/message.ts'
    const { useFrontendUpdateStore } = await import(frontendPath)
    const { useDesktopUpdateStore } = await import(nativePath)
    const { useMessageStore } = await import(messagePath)
    await useFrontendUpdateStore.getState().checkManual()
    const frontendMessage = useMessageStore.getState().message
    await useDesktopUpdateStore.getState().check(true)
    return {
      frontendMessage,
      combinedMessage: useMessageStore.getState().message,
      checking: useFrontendUpdateStore.getState().manualChecking,
      code: useFrontendUpdateStore.getState().state?.code,
    }
  })
  expect(result).toEqual({
    frontendMessage: null,
    combinedMessage: null,
    checking: false,
    code: 'nativeUpgradeRequired',
  })
  await expect(page.getByTestId('frontend-update')).not.toBeVisible()
  await page.evaluate(() => sessionStorage.setItem('native-offer', '1'))
  await page.getByTestId('desktop-check-update').click()
  await expect(page.getByTestId('desktop-update-details')).toContainText('Native release notes')
  await expect(page.getByTestId('frontend-update')).not.toBeVisible()
})

test('frontend updates use refresh wording and wait for capture to finish', async ({ page }) => {
  await page.goto('/settings?showcase=1')
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await expect(page.getByTestId('desktop-export-logs')).toBeEnabled()
  await page.evaluate(async () => {
    const path = '/src/stores/updates/frontend.ts'
    const { useFrontendUpdateStore } = await import(path)
    useFrontendUpdateStore.setState({
      open: true,
      state: { status: 'downloading', currentVersion: '0.1.0' },
    })
  })
  const dialog = page.getByTestId('frontend-update')
  await expect(dialog).toContainText('界面有更新')
  await expect(dialog).toContainText('正在下载界面更新')
  await expect(dialog).not.toContainText('→')
  await expect(dialog.getByText('刷新并更新', { exact: true })).toHaveCount(0)
  await page.evaluate(async () => {
    const frontendPath = '/src/stores/updates/frontend.ts'
    const desktopPath = '/src/stores/desktop.ts'
    const { useFrontendUpdateStore } = await import(frontendPath)
    const { useDesktopStore } = await import(desktopPath)
    useFrontendUpdateStore.setState({
      state: {
        status: 'ready',
        currentVersion: '0.1.0',
        version: '0.1.1',
        notes: 'UI release notes',
      },
    })
    useDesktopStore.setState({ pending: true })
  })
  await expect(dialog).not.toContainText('0.1.0 → 0.1.1')
  await expect(dialog).not.toContainText('UI release notes')
  await expect(dialog).toContainText('资源已下载，刷新界面即可应用更新')
  await expect(dialog).toContainText('采集或传输完成后即可刷新界面')
  await expect(dialog).not.toContainText('重启')
  const apply = dialog.getByText('刷新并更新', { exact: true })
  await expect(apply).toBeDisabled()
  await page.evaluate(async () => {
    const path = '/src/stores/desktop.ts'
    const { useDesktopStore } = await import(path)
    useDesktopStore.setState({ pending: false })
  })
  await expect(apply).toBeEnabled()
  await apply.click()
  // The preview host rejects applying updates; the error must describe the frontend action.
  await expect(page.getByText('无法应用界面更新，请重试', { exact: true })).toBeVisible()
  await dialog.getByText('稍后', { exact: true }).click()
  await expect(dialog).not.toBeVisible()
})

test('manual and background frontend checks share one in-flight status request', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__WUWA_TAURI__ = true
    window.__WUWA_SETTINGS__ = { gamePath: '', language: 'zh-CN', theme: 'auto' }
    window.__WUWA_HOST__ = {
      nativeVersion: '0.1.0',
      frontendVersion: '0.1.0',
      protocolMajor: 3,
      capabilities: {},
      updatesConfigured: true,
      nativeInstallAllowed: true,
      systemLanguage: 'zh-CN',
    }
  })
  await page.route('**/src/platform/tauri-host.ts*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      import { createMockHost } from '/src/platform/mock-host.ts';
      export async function createTauriHost(emit) {
        let until = 0, checks = 0, active = 0, maxActive = 0;
        return {
          ...createMockHost(emit),
          frontendReady: async () => null,
          frontendCheck: async () => { checks++; until = Date.now() + 2400; sessionStorage.setItem('frontend-checks', String(checks)); },
          frontendStatus: async () => {
            active++; maxActive = Math.max(active, maxActive);
            sessionStorage.setItem('frontend-status-concurrency', String(maxActive));
            await new Promise(resolve => setTimeout(resolve, 80));
            active--;
            return { status: Date.now() < until ? 'checking' : 'current', currentVersion: '0.1.0' };
          },
        };
      }
    `,
    }),
  )
  await page.goto('/settings')
  await expect(page.getByTestId('desktop-export-logs')).toBeEnabled()
  await page.evaluate(async () => {
    const path = '/src/stores/updates/frontend.ts'
    const { useFrontendUpdateStore } = await import(path)
    const store = useFrontendUpdateStore.getState()
    await Promise.all([store.check(), store.check(), store.check()])
  })
  expect(await page.evaluate(() => sessionStorage.getItem('frontend-checks'))).toBe('1')
  expect(await page.evaluate(() => sessionStorage.getItem('frontend-status-concurrency'))).toBe('1')
})
