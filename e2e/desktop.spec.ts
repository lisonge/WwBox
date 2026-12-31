import {
  selectValue,
  openCapture,
  revealToolbarActions,
  openGameSettings,
} from './select-helpers.ts'
import { expect, test } from '@playwright/test'
import type { CollectionDiagnostic } from '#src/platform/bridge.ts'
import type { HostMessage } from '#src/platform/host.ts'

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

test('browser mock shows installed resource indicators', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 560 })
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const quality = page.getByTestId('resource-quality')
  await expect(quality).toHaveText('自动（高清）')
  await quality.click()
  const menu = page.locator('.w-select-popover:popover-open')
  await expect(menu.getByTestId('local-resource-icon')).toHaveCount(2)
  await menu.locator('[data-value="hd"]').getByTestId('local-resource-icon').hover()
  await expect(page.locator('.w-tooltip')).toHaveText('已检测到本地资源')
  await expect(menu.locator('[data-value="sd"]')).toBeVisible()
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
            if (method === 'state.get') result = { stage: 'ready', busy: false }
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

test('capture checks running programs before SDK setup and on automatic resume', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let receive: (data: HostMessage | { id: string; result: unknown }) => void
    let installed = false
    let checks = 0
    const calls: string[] = []
    window.__WUWA_TEST_HOST__ = {
      webview: {
        addEventListener: (_, listener) => {
          receive = (data) => listener(new MessageEvent('message', { data }))
        },
        postMessage: (raw) => {
          const { id, method, params } = raw as {
            id: string
            method: string
            params?: { checkRunning?: boolean }
          }
          let result: unknown = null
          if (method === 'settings.get')
            result = { gamePath: 'C:/Game/Wuthering Waves.exe', language: 'zh-CN' }
          if (method === 'state.get') result = { stage: 'ready', busy: false, error: null }
          if (method === 'game.quality') {
            const runningPrograms = params?.checkRunning
              ? [['game', 'launcher', 'wegame'], [], ['wegame'], []][checks++]
              : []
            result = { selected: 'hd', localTiers: ['hd'], wegame: true, runningPrograms }
          }
          if (method === 'sdk.hasFiles') result = installed
          if (method === 'sdk.check')
            result = { status: installed ? 'ready' : 'missing', installed, received: 0, total: 100 }
          if (method === 'sdk.prepare') result = installed = true
          if (method === 'export.start')
            receive({ event: 'state', data: { busy: true, stage: 'login', error: null } })
          if (checks) {
            calls.push(method)
            sessionStorage.setItem('capture-calls', JSON.stringify(calls))
          }
          receive({ id, result })
        },
      },
    }
  })
  await page.goto('/achievement')
  await openCapture(page)
  const hint = page.getByTestId('capture-launch-hint')
  const start = page.getByTestId('sdk-prepare')
  const error = page.locator('.w-message[data-type="error"]')
  const calls = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem('capture-calls')!) as string[])
  await expect(hint).toContainText(
    '采集前及采集过程中请勿自行启动游戏或打开任何启动器（包括 WeGame）',
  )
  await start.click()
  await expect(error).toHaveText('请先退出鸣潮游戏进程、库洛游戏启动器和WeGame，再开始采集')
  expect(await calls()).toEqual(['game.quality'])
  await expect(start).toBeEnabled()
  await start.click()
  await expect(error).toHaveText('请先退出WeGame，再开始采集')
  expect(await calls()).not.toContain('export.start')
  await page.getByTestId('开始采集').click()
  await expect(page.getByTestId('停止采集')).toBeEnabled()
  await expect(hint).toBeVisible()
  expect((await calls()).filter((method) => method === 'export.start')).toHaveLength(1)
})

test('desktop bridge preserves progress while switching language and supports cancellation', async ({
  page,
}) => {
  test.slow()
  await page.clock.install()
  await page.addInitScript(() => {
    let listener: (event: { data: unknown }) => void
    let settings = {
      gamePath: 'C:/Game/Wuthering Waves.exe',
      quality: 'auto',
      language: 'zh-CN',
    }
    let state = { stage: 'ready', busy: false, error: null }
    window.addEventListener('test-collection-state', (event) => {
      state = { ...state, ...(event as CustomEvent<Partial<typeof state>>).detail }
      listener({ data: { event: 'state', data: state } })
    })
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      configurable: true,
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof listener) => {
            listener = callback
          },
          postMessage: (message: { id: string; method: string; params: typeof settings }) => {
            let result: unknown = null
            if (message.method === 'game.quality')
              result = message.params.gamePath.startsWith('D:')
                ? null
                : { selected: 'hd', localTiers: ['hd', 'uhd'] }
            if (message.method === 'game.detect') result = 'D:/Games/Wuthering Waves.exe'
            if (message.method === 'game.choose') result = 'E:/Game/Wuthering Waves.exe'
            if (message.method === 'settings.get') result = settings
            if (message.method === 'state.get') result = state
            if (message.method === 'settings.save')
              result = settings = { ...settings, ...message.params }
            if (message.method === 'export.start') {
              if (settings.gamePath.startsWith('D:') && (settings.quality ?? 'auto') === 'auto')
                result = 'qualityRequired'
              else state = { ...state, stage: 'starting', busy: true }
            }
            if (message.method === 'export.cancel')
              state = { ...state, stage: 'cancelled', busy: false }
            if (message.method === 'collection.exportLogs')
              result = localStorage.getItem('save-logs-result') === 'saved'
            if (message.method.startsWith('collection.'))
              localStorage.setItem('collection-diagnostic-action', message.method)
            queueMicrotask(() => {
              listener({ data: { id: message.id, result } })
              listener({ data: { event: 'state', data: state } })
            })
          },
        },
      },
    })
  })
  await page.goto('/settings')
  const pathInput = page.getByTestId('游戏安装路径')
  const logsButton = page.getByTestId('desktop-export-logs')
  await logsButton.click()
  await expect(logsButton).toBeEnabled()
  await expect(page.locator('.w-message')).toHaveCount(0)
  await page.evaluate(() => localStorage.setItem('save-logs-result', 'saved'))
  await logsButton.click()
  await expect(page.locator('.w-message[data-type="success"]')).toHaveText('日志已保存')
  await page.locator('.w-message-close').click()
  await page.mouse.move(0, 0)
  await openGameSettings(page)
  await expect(pathInput).toHaveAttribute('placeholder', '请选择 Wuthering Waves.exe')
  const detect = page.getByTestId('自动检测游戏安装路径')
  await page.keyboard.press('Tab')
  await detect.focus()
  await expect(detect).toHaveText('')
  await expect(page.locator('.w-tooltip')).toHaveText('自动检测游戏安装路径')
  await detect.press('Escape')
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  await expect(page.getByTestId('game-settings-card')).toBeVisible()
  await openGameSettings(page)
  await detect.click()
  await expect(pathInput).toHaveValue('D:/Games/Wuthering Waves.exe')
  const quality = page.getByTestId('resource-quality')
  await expect(quality).toHaveText('自动（未识别）')
  await openCapture(page)
  await page.getByTestId('开始采集').click()
  await expect(page.locator('.w-message')).toContainText('无法识别资源档位，请选择已安装的档位')
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
  await quality.click()
  await page.locator('[popover]:popover-open [data-value="sd"]').click()
  await page.getByTestId('command-confirm-accept').click()
  await expect(quality).toHaveText('标清')
  await page.getByTestId('close-capture').click()
  await expect(page.getByTestId('capture-dialog')).toHaveCount(0)
  await openCapture(page)
  await page.getByTestId('开始采集').click()
  await page.locator('.desktop-export-toggle[data-running="true"]').click()
  await revealToolbarActions(page)
  await openGameSettings(page)
  await selectValue(page, quality, 'auto')
  await page.getByTestId('打开系统文件选择器').click()
  await expect(pathInput).toHaveValue('E:/Game/Wuthering Waves.exe')
  await expect(quality).toHaveText('自动（高清）')
  await quality.click()
  const menu = page.locator('.w-select-popover:popover-open')
  await expect(menu.getByTestId('local-resource-icon')).toHaveCount(2)
  await menu.locator('[data-value="hd"]').getByTestId('local-resource-icon').hover()
  await expect(page.locator('.w-tooltip')).toHaveText('已检测到本地资源')
  await menu.locator('[data-value="uhd"]').click()
  await expect(quality.getByTestId('local-resource-icon')).toHaveCount(0)
  await expect(quality).toHaveText('超高清')
  await openCapture(page)
  await expect(page.getByTestId('capture-launch-hint')).toHaveText(
    '工具箱会自动启动鸣潮，采集前及采集过程中请勿自行启动游戏或打开任何启动器（包括 WeGame）',
  )
  await expect(page.locator('.desktop-stage')).toHaveCount(0)
  await page.getByTestId('开始采集').click()
  const stage = page.locator('.desktop-stage')
  const body = page.locator('.desktop-description')
  const emitStage = (stage: string, busy: boolean) =>
    page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent('test-collection-state', { detail })),
      { stage, busy },
    )
  await expect(stage).toContainText('正在启动鸣潮')
  const elapsed = page.getByTestId('launch-elapsed')
  await expect(elapsed).toBeVisible()
  const spinner = stage.locator('[data-icon="loader-circle"]')
  await expect(spinner).toBeVisible()
  await page.clock.fastForward(26000)
  await expect(elapsed).toHaveText(/已等待 2[6-9] 秒/)
  await emitStage('starting', true)
  await expect(elapsed).toHaveText(/已等待 2[6-9] 秒/)
  await expect(body).toHaveText('游戏启动可能需要较长时间，请耐心等待，切勿手动启动游戏')
  await emitStage('login', true)
  await expect(elapsed).toHaveCount(0)
  await expect(stage).toHaveText('等待进入游戏')
  await expect(body).toHaveText('请在已打开的鸣潮窗口中登录并进入游戏，数据同步后将自动开始采集')
  await expect(page.getByTestId('停止采集')).toBeEnabled()
  await expect(page.locator('.desktop-export-toggle svg')).toHaveAttribute('data-icon', 'stop')
  await expect(page.getByTestId('close-capture')).toBeDisabled()
  await page.getByTestId('停止采集').click()
  await revealToolbarActions(page)
  await openGameSettings(page)
  // Simulate a host capture already in progress while settings are visible.
  await emitStage('login', true)
  await expect(page.getByTestId('游戏安装路径')).toBeDisabled()
  await expect(logsButton).toBeDisabled()
  await selectValue(page, page.locator('.w-language-switch'), 'en')
  await openCapture(page)
  await expect(body).toHaveText(
    'Use the open Wuthering Waves window to sign in and enter the game. Capture starts automatically after sync',
  )
  await page.getByTestId('Stop capture').click()
  await expect(
    page.getByText('Capture stopped. Exit Wuthering Waves before starting another capture'),
  ).toBeVisible()
  await expect(page.getByTestId('Start capture')).toBeEnabled()
  await expect(spinner).toHaveCount(0)

  await page.locator('.w-message-close').click()
  await expect(page.locator('.w-message')).toHaveCount(0)
  await page.getByTestId('Start capture').click()
  await emitStage('login', true)
  await expect(stage).toHaveText('Waiting for you to enter the game')
  await emitStage('gameExited', false)
  const notice = page.getByTestId('collection-notice')
  await expect(notice).toContainText('Wuthering Waves has closed')
  await expect(notice).toContainText('Select “Start capture” to try again')
  await expect(notice).toContainText('If the game restarted automatically, exit it first')
  await expect(page.getByTestId('Start capture')).toBeDisabled()
  await notice.getByText('Got it', { exact: true }).click()
  await expect(notice).toHaveCount(0)

  await page.getByTestId('Start capture').click()
  await expect(stage).toContainText('Starting Wuthering Waves')
  await expect(elapsed).toHaveText(/Elapsed: [0-2] s/)
  await emitStage('reading', true)
  await expect(elapsed).toHaveCount(0)
  await expect(stage).toHaveText('Capturing game progress')
  await expect(body).toHaveText('Keep the game running while your progress is verified')
  await emitStage('closing', true)
  await expect(stage).toHaveText('Closing Wuthering Waves')
  await expect(body).toContainText('Data read')
  await expect(page.getByTestId('Stop capture')).toBeDisabled()
  await emitStage('closeFailed', false)
  await expect(notice).toContainText(
    'Close Wuthering Waves manually and retry; the existing archive is unchanged',
  )
  await expect(page.locator('.w-message')).toHaveCount(0)
  await notice.getByText('Got it', { exact: true }).click()
  await expect(page.getByTestId('Start capture')).toBeEnabled()

  await page.getByTestId('Start capture').click()
  await emitStage('reading', true)
  const failed = {
    stage: 'failed',
    busy: false,
    collectionDiagnostic: {
      id: 'capture-fixture',
      code: 'fieldMissing',
      phase: 'model',
      field: 'AchievementMap',
      attempts: null,
      nativeErrorCode: null,
      directory: 'C:/Game/artifacts/capture-fixture',
      detail: 'Missing Mono field AchievementMap',
    },
  }
  const emitFailure = (diagnostic: CollectionDiagnostic = failed.collectionDiagnostic) =>
    page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent('test-collection-state', { detail })),
      { ...failed, collectionDiagnostic: diagnostic },
    )
  await emitFailure()
  await expect(notice).toContainText('Required field AchievementMap is missing')
  await expect(notice).toContainText('Locating and reading progress data')
  const detail = notice.getByTestId('collection-diagnostics-detail')
  await expect(detail).toHaveText(failed.collectionDiagnostic.detail)
  await expect(notice).not.toContainText(failed.collectionDiagnostic.directory)
  await page.evaluate(() => localStorage.removeItem('collection-diagnostic-action'))
  await notice.getByText('Export logs', { exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('collection-diagnostic-action')))
    .toBe('collection.exportLogs')
  const beforeClose = await notice.locator(':scope > div:first-child').textContent()
  const duringClose = await notice.evaluate(async (dialog) => {
    const result = new Promise<string | null>((resolve) => {
      const observer = new MutationObserver(() => {
        if (dialog.dataset.state !== 'closing') return
        resolve(dialog.querySelector(':scope > div:first-child')!.textContent)
        observer.disconnect()
      })
      observer.observe(dialog, { attributes: true })
    })
    dialog.querySelector<HTMLButtonElement>('[data-testid=capture-notice-acknowledge]')!.click()
    return result
  })
  expect(duringClose).toBe(beforeClose)
  await emitFailure()
  await expect(notice).toHaveCount(0)
  await expect(page.getByTestId('Start capture')).toBeEnabled()

  const readFailure = {
    ...failed.collectionDiagnostic,
    id: 'read-failure',
    code: 'memoryRead',
    field: null,
    nativeErrorCode: 5,
    detail:
      'read achievement model (attempt 1, snapshot 2): ReadProcessMemory failed (requested=8, actual=0): Access is denied. (os error 5)',
  }
  await emitFailure(readFailure)
  await expect(notice).toContainText('The game process memory could not be read')
  await expect(notice).toContainText('Stage: Locating and reading progress data')
  await expect(notice).toContainText('Error code: memoryRead')
  await expect(notice).toContainText('System error code: 5')
  await expect(detail).toHaveText(readFailure.detail)
  await notice.getByTestId('capture-notice-acknowledge').click()
  await expect(notice).toHaveCount(0)

  const invalidModel = {
    ...failed.collectionDiagnostic,
    id: 'invalid-model',
    code: 'invalidModel',
    phase: 'validation',
    field: null,
    detail: 'read achievement model (attempt 1, snapshot 1): missing field AchievementMap',
  }
  await emitFailure(invalidModel)
  await expect(notice).toContainText('The progress data has an unexpected structure')
  await expect(notice).toContainText('Stage: Validating progress data')
  await expect(notice).toContainText('Error code: invalidModel')
  await expect(notice).not.toContainText('System error code')
  await expect(detail).toHaveText(invalidModel.detail)
  await notice.getByTestId('capture-notice-acknowledge').click()
  await expect(notice).toHaveCount(0)

  const unstable = {
    ...invalidModel,
    id: 'unstable-snapshot',
    code: 'unstable',
    attempts: 8,
    detail: 'no stable snapshot after 8 attempts: achievement snapshots differ',
  }
  await emitFailure(unstable)
  await expect(notice).toContainText('No stable snapshot was captured after 8 attempts')
  await expect(notice).toContainText('Error code: unstable')
  await expect(detail).toHaveText(unstable.detail)
})

// Unified archive replacement, persistence and deletion are covered by accounts.spec.ts and capture-archives.spec.ts.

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

test('rediscovering the selected game preserves resource and channel detection', async ({
  page,
}) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const quality = page.getByTestId('resource-quality')
  await expect(quality).toHaveText('自动（高清）')
  await expect(page.getByTestId('game-channel')).toHaveText('国服（WeGame）')
  await page.getByTestId('自动检测游戏安装路径').click()
  await expect(quality).toHaveText('自动（高清）')
  await expect(page.getByTestId('game-channel')).toHaveText('国服（WeGame）')
  await page.getByTestId('打开系统文件选择器').click()
  await quality.click()
  await expect(
    page.locator('.w-select-popover:popover-open').getByTestId('local-resource-icon'),
  ).toHaveCount(2)
})

test('missing resource tier requires confirmation and cancel preserves selection', async ({
  page,
}) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const quality = page.getByTestId('resource-quality')
  await expect(quality).toHaveText('自动（高清）')
  await selectValue(page, quality, 'sd')
  const dialog = page.getByTestId('command-confirm-dialog')
  await expect(dialog).toContainText('游戏启动可能报错')
  await expect(quality).toHaveText('自动（高清）')
  await page.getByTestId('command-confirm-cancel').click()
  await expect(dialog).toHaveCount(0)
  await expect(quality).toHaveText('自动（高清）')
  await selectValue(page, quality, 'sd')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(quality).toHaveText('自动（高清）')
  await selectValue(page, quality, 'sd')
  await page.getByTestId('command-confirm-accept').click()
  await expect(dialog).toHaveCount(0)
  await expect(quality).toHaveText('标清')
  await selectValue(page, quality, 'hd')
  await expect(quality).toHaveText('高清')
  await expect(dialog).toHaveCount(0)
  await selectValue(page, quality, 'auto')
  await expect(quality).toHaveText('自动（高清）')
  await expect(dialog).toHaveCount(0)
})

test('prepare the environment in settings or start capture with one action', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  const environment = page.getByTestId('game-settings-card')
  await expect(environment).toContainText('WeGame')
  await expect(environment).toContainText('资源档位')
  await expect(page.getByTestId('sdk-state')).toHaveText('未准备')
  await expect(environment).toContainText('278.5 MiB')
  await page.getByTestId('sdk-prepare').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('已就绪')
  await expect(environment).toContainText('4.0.0')
  await expect(environment).toContainText('1.38 GiB')
  await expect(page.getByTestId('sdk-delete')).toBeVisible()
  await page.getByTestId('sdk-check').click()
  await page.getByTestId('app-nav-achievements').click()
  await openCapture(page)
  await expect(page.getByTestId('开始采集')).toBeEnabled()
  const row = page.getByTestId('game-settings-card').getByTestId('sdk-settings')
  await expect(row).toContainText('已就绪')
  await expect(row).toContainText('4.0.0')
  await expect(row).not.toContainText('GiB')
  await expect(page.getByTestId('sdk-delete')).toHaveCount(0)
  await page.reload()
  await openCapture(page)
  await expect(page.getByTestId('sdk-prepare')).toHaveText('下载并开始采集')
  await expect(page.getByTestId('开始采集')).toHaveCount(0)
  await expect(row.getByTestId('sdk-download')).toHaveText('下载')
  await page.getByTestId('sdk-prepare').click()
  await expect(page.getByTestId('停止采集')).toBeVisible()
})

test('downloading inside the environment row prepares without launching the game', async ({
  page,
}) => {
  await page.goto('/achievement?mock=1')
  await openCapture(page)
  const dialog = page.getByTestId('capture-dialog')
  const row = dialog.getByTestId('sdk-settings')
  const download = row.getByTestId('sdk-download')
  await expect(download).toHaveText('下载')
  await expect(dialog.getByTestId('sdk-prepare')).toHaveText('下载并开始采集')
  const height = await dialog.evaluate((el) => (el as HTMLElement).offsetHeight)
  await download.click()
  await expect(row).toContainText('已就绪')
  await expect(download).toHaveCount(0)
  await expect(dialog.getByTestId('开始采集')).toBeEnabled()
  await expect(dialog.getByTestId('close-capture')).toBeEnabled()
  expect(await dialog.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(height)
  await dialog.getByTestId('开始采集').click()
  await expect(dialog.getByTestId('停止采集')).toBeVisible()
})

test('capture keeps the environment row stable and rechecks only after a path change or explicit check', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let receive: (data: unknown) => void
    let checks = 0
    let gamePath = 'C:/Game/Wuthering Waves.exe'
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      value: {
        webview: {
          addEventListener: (_: string, listener: (event: { data: unknown }) => void) => {
            receive = (data) => listener({ data })
          },
          postMessage: ({
            id,
            method,
            params,
          }: {
            id: string
            method: string
            params?: { gamePath: string }
          }) => {
            let result: unknown = null
            if (method === 'settings.get') result = { gamePath, language: 'zh-CN' }
            if (method === 'settings.save' && params) {
              gamePath = params.gamePath
              result = params
            }
            if (method === 'state.get') result = { stage: 'ready', busy: false, error: null }
            if (method === 'game.quality')
              result = {
                selected: 'sd',
                localTiers: ['sd'],
                wegame: false,
                channel: gamePath.startsWith('D:')
                  ? 'bilibili'
                  : gamePath.startsWith('E:')
                    ? 'global'
                    : 'official',
              }
            if (method === 'export.start') sessionStorage.setItem('started', 'yes')
            if (method === 'sdk.check') {
              sessionStorage.setItem('check-count', String(++checks))
              result =
                checks === 1
                  ? { status: 'missing', received: 0, total: 319151136 }
                  : { status: 'ready', installedVersion: '4.0.0' }
              if (checks === 1) {
                window.addEventListener('resolve-check', () => receive({ id, result }), {
                  once: true,
                })
                return
              }
            }
            queueMicrotask(() => receive({ id, result }))
          },
        },
      },
    })
  })
  await page.goto('/achievement')
  await openCapture(page)
  const dialog = page.getByTestId('capture-dialog')
  const row = dialog.getByTestId('game-settings-card').getByTestId('sdk-settings')
  const count = () => page.evaluate(() => Number(sessionStorage.getItem('check-count')))
  const height = () => dialog.evaluate((el) => (el as HTMLElement).offsetHeight)
  await expect.poll(count).toBe(1)
  await expect(row).toContainText('检查中')
  await expect(dialog.getByText('检查中', { exact: true })).toHaveCount(1)
  await expect(dialog.locator('.desktop-export-toggle')).toBeDisabled()
  const initialHeight = await height()
  await page.evaluate(() => window.dispatchEvent(new Event('resolve-check')))
  await expect(row).toContainText('304.4 MiB')
  expect(await height()).toBe(initialHeight)
  await page.getByTestId('close-capture').click()
  await expect(dialog).toHaveCount(0)
  await openCapture(page)
  await expect(row).toContainText('304.4 MiB')
  await expect(page.getByTestId('sdk-prepare')).toBeEnabled()
  expect(await count()).toBe(1)
  await dialog.locator('#game-path').fill('D:/Game/Wuthering Waves.exe')
  await dialog.locator('#game-path').blur()
  await expect(dialog.getByTestId('game-channel')).toHaveText('国服（哔哩哔哩）')
  await expect(row).toContainText('已就绪')
  expect(await height()).toBe(initialHeight)
  expect(await count()).toBe(2)
  await page.getByTestId('close-capture').click()
  await expect(dialog).toHaveCount(0)
  await openGameSettings(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('已就绪')
  expect(await count()).toBe(2)
  await page.getByTestId('sdk-check').click()
  await expect.poll(count).toBe(3)
  await page
    .locator('#game-path')
    .fill('E:/Steam/steamapps/common/Wuthering Waves/Wuthering Waves.exe')
  await page.locator('#game-path').blur()
  await expect(page.getByTestId('game-channel')).toHaveText('国际服')
  await expect(page.getByTestId('sdk-settings')).toHaveCount(0)
  await openCapture(page)
  await expect(dialog.getByTestId('game-channel')).toHaveText('国际服')
  await expect(row).toHaveCount(0)
  await dialog.getByTestId('开始采集').click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('started'))).toBe('yes')
  expect(await count()).toBe(3)
})

test('SDK download progress can be reopened and cancelled; check failure can retry', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let listener: (event: { data: unknown }) => void
    let preparationId = ''
    const initialStatus = localStorage.getItem('sdk-first-install') ? 'missing' : 'outdated'
    let sdk = { status: initialStatus, received: 0, total: 100 }
    const settings = {
      gamePath: 'C:/WeGame/Wuthering Waves.exe',
      language: 'zh-CN',
      quality: 'auto',
    }
    let state = { stage: 'ready', busy: false, error: null, sdkStatus: sdk }
    const send = (data: unknown) => listener({ data })
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      configurable: true,
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof listener) => {
            listener = callback
          },
          postMessage: (message: { id: string; method: string }) => {
            if (message.method === 'sdk.check' && localStorage.getItem('sdk-check-fail')) {
              queueMicrotask(() => send({ id: message.id, error: 'Network unavailable' }))
              return
            }
            let result: unknown = null
            if (message.method === 'settings.get') result = settings
            if (message.method === 'state.get') result = state
            if (message.method === 'game.quality')
              result = { selected: 'sd', localTiers: ['sd'], wegame: true }
            if (message.method === 'sdk.check')
              result = {
                ...sdk,
                status: localStorage.getItem('sdk-incompatible') ? 'incompatible' : sdk.status,
                total: localStorage.getItem('sdk-zero') ? 0 : sdk.total,
              }
            if (message.method === 'sdk.prepare') {
              preparationId = message.id
              sdk = { status: 'downloading', received: 50, total: 100 }
              state = { ...state, stage: 'wegameDownloading', busy: true, sdkStatus: sdk }
              queueMicrotask(() => send({ event: 'state', data: state }))
              return
            }
            if (message.method === 'export.cancel') {
              sdk = { status: initialStatus, received: 0, total: 100 }
              state = { ...state, stage: 'cancelled', busy: false, sdkStatus: sdk }
              queueMicrotask(() => {
                send({ event: 'state', data: state })
                send({ id: preparationId, result: false })
              })
            }
            queueMicrotask(() => send({ id: message.id, result }))
          },
        },
      },
    })
  })
  await page.goto('/achievement/export')
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('需要更新')
  await expect(page.getByTestId('sdk-prepare')).toHaveText('更新并开始采集')
  await page.getByTestId('sdk-prepare').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('下载中')
  await expect(page.getByTestId('sdk-download-summary')).toContainText('MiB')
  await expect(page.getByTestId('sdk-download-progress')).toBeVisible()
  await expect(page.getByTestId('sdk-info')).toHaveCount(0)
  await page.getByTestId('close-capture').click()
  await expect(page.getByTestId('capture-dialog')).toHaveCount(0)
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('下载中')
  await page.getByTestId('capture-dialog').getByText('取消下载', { exact: true }).click()
  await expect(page.getByTestId('sdk-state')).toHaveText('需要更新')
  await expect(page.getByTestId('capture-dialog')).toContainText('需要更新')
  await expect(page.getByTestId('sdk-prepare')).toBeEnabled()
  expect(
    await page.evaluate(async () => {
      const url = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .find((url) => /\/src\/stores\/desktop\.ts(?:\?|$)/.test(url))!
      const { useDesktopStore } = await import(url)
      return useDesktopStore.getState().sdkResume
    }),
  ).toBe(false)

  await page.evaluate(() => localStorage.setItem('sdk-zero', '1'))
  await page.reload()
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('需要更新')
  await expect(page.getByTestId('sdk-download-summary')).toHaveCount(0)
  await expect(page.getByTestId('capture-dialog')).not.toContainText('复用')
  await expect(page.getByTestId('capture-dialog')).not.toContainText('0 MiB')
  await expect(page.getByTestId('sdk-prepare')).toHaveText('更新并开始采集')
  await page.evaluate(() => localStorage.setItem('sdk-check-fail', '1'))
  await page.reload()
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('检查失败')
  await expect(page.getByTestId('sdk-prepare')).toHaveCount(0)
  await page.getByTestId('sdk-state').hover()
  await expect(page.locator('.w-tooltip')).toContainText('Network unavailable')
  await page.getByTestId('sdk-check').hover()
  await page.evaluate(() => localStorage.removeItem('sdk-check-fail'))
  await page.getByTestId('sdk-check').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('需要更新')
  await page.evaluate(() => localStorage.setItem('sdk-incompatible', '1'))
  await page.reload()
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('请选择有效的鸣潮游戏安装路径')
  await expect(page.getByTestId('capture-dialog')).toContainText('请选择有效的鸣潮游戏安装路径')
  await expect(page.getByTestId('sdk-prepare')).toHaveCount(0)
  await expect(page.getByTestId('sdk-check')).toBeVisible()
  await page.evaluate(() => localStorage.removeItem('sdk-incompatible'))
  await page.getByTestId('sdk-check').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('需要更新')
  await expect(page.getByTestId('sdk-download-progress')).toHaveCount(0)
  await expect(page.getByTestId('sdk-prepare')).toBeEnabled()
  await page.evaluate(() => {
    localStorage.setItem('sdk-first-install', '1')
    localStorage.removeItem('sdk-zero')
  })
  await page.reload()
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('未准备')
  await page.getByTestId('sdk-prepare').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('下载中')
  await page.getByTestId('capture-dialog').getByText('取消下载', { exact: true }).click()
  await expect(page.getByTestId('sdk-state')).toHaveText('未准备')
  await expect(page.getByTestId('capture-dialog')).toContainText('未准备')
  await expect(page.getByTestId('capture-dialog')).not.toContainText('准备已中断')
  await expect(page.getByTestId('sdk-prepare')).toHaveText('下载并开始采集')
  await page.reload()
  await openCapture(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('未准备')
})

for (const closeDuringPreparation of [false, true]) {
  test(`SDK lifecycle keeps user-controlled visibility (closed=${closeDuringPreparation})`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      let listener: (event: { data: unknown }) => void
      let preparationId = ''
      let sdk = { status: 'missing', received: 0, total: 100 }
      let state = {
        stage: 'ready',
        busy: false,

        error: null as string | null,
        sdkStatus: sdk,
      }
      const settings = {
        gamePath: 'C:/Official/Wuthering Waves.exe',
        language: 'zh-CN',
        quality: 'auto',
      }
      const send = (data: unknown) => listener({ data })
      const calls: string[] = []
      window.addEventListener('sdk-step', (event) => {
        const status = (event as CustomEvent<string>).detail
        sdk = { status, received: status === 'downloading' ? 50 : 100, total: 100 }
        const finished = status === 'ready' || status === 'failed'
        state = {
          ...state,
          sdkStatus: sdk,
          busy: !finished,
          stage:
            status === 'ready'
              ? 'sdkReady'
              : status === 'failed'
                ? 'failed'
                : status === 'downloading'
                  ? 'wegameDownloading'
                  : 'wegameLinking',
          error: status === 'failed' ? 'Test download failure' : null,
        }
        send({ event: 'state', data: state })
        if (finished) send({ id: preparationId, result: status === 'ready' })
      })
      Object.defineProperty(window, '__WUWA_TEST_HOST__', {
        configurable: true,
        value: {
          webview: {
            addEventListener: (_: string, callback: typeof listener) => {
              listener = callback
            },
            postMessage: (message: { id: string; method: string; params?: unknown }) => {
              calls.push(message.method)
              localStorage.setItem('sdk-calls', JSON.stringify(calls))
              if (message.method === 'sdk.check')
                localStorage.setItem('sdk-check-updates', String(message.params))
              let result: unknown = null
              if (message.method === 'settings.get') result = settings
              if (message.method === 'state.get') result = state
              if (message.method === 'game.quality')
                result = { selected: 'sd', localTiers: ['sd'], wegame: false }
              if (message.method === 'sdk.check') result = sdk
              if (message.method === 'sdk.prepare') {
                preparationId = message.id
                sdk = { status: 'downloading', received: 0, total: 100 }
                state = {
                  ...state,
                  sdkStatus: sdk,
                  stage: 'wegameDownloading',
                  busy: true,
                  error: null,
                }
                queueMicrotask(() => send({ event: 'state', data: state }))
                return
              }
              if (message.method === 'export.start') {
                state = { ...state, stage: 'login', busy: true }
                queueMicrotask(() => send({ event: 'state', data: state }))
              }
              if (message.method === 'export.cancel') {
                state = { ...state, stage: 'cancelled', busy: false }
                queueMicrotask(() => send({ event: 'state', data: state }))
              }
              queueMicrotask(() => send({ id: message.id, result }))
            },
          },
        },
      })
    })
    await page.goto('/achievement/export')
    await openCapture(page)
    await expect(page.getByTestId('game-channel')).toHaveText('国服')
    await expect(page.getByTestId('sdk-state')).toHaveText('未准备')
    await expect(page.getByTestId('开始采集')).toHaveCount(0)
    const dialog = page.getByTestId('capture-dialog')
    await page.getByTestId('sdk-prepare').click()
    await expect(dialog).toContainText('下载中')
    await expect(dialog).not.toContainText('正在检查采集环境')
    await expect(dialog).not.toContainText('正在配置')
    const callsBefore = await page.evaluate(
      () => JSON.parse(localStorage.getItem('sdk-calls')!) as string[],
    )
    const step = (status: string) =>
      page.evaluate(
        (detail) => window.dispatchEvent(new CustomEvent('sdk-step', { detail })),
        status,
      )
    if (closeDuringPreparation) {
      await page.getByTestId('close-capture').click()
      await expect(dialog).toHaveCount(0)
    } else {
      await step('failed')
      await expect(dialog).toContainText('准备失败')
      await page.getByTestId('sdk-prepare').click()
      await expect(dialog).toContainText('下载中')
      await expect(dialog).not.toContainText('正在检查采集环境')
    }
    await step('downloading')
    if (closeDuringPreparation) await expect(dialog).toHaveCount(0)
    else await expect(page.getByTestId('sdk-state')).toHaveText('下载中')
    await step('preparing')
    if (closeDuringPreparation) await expect(dialog).toHaveCount(0)
    else await expect(page.getByTestId('sdk-state')).toHaveText('准备中')
    await step('ready')
    if (closeDuringPreparation) {
      await expect(dialog).toHaveCount(0)
      await openCapture(page)
      await expect(page.getByTestId('停止采集')).toBeVisible()
    }
    await expect(page.getByTestId('停止采集')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('sdk-check-updates'))).toBe('false')
    const callsAfter = await page.evaluate(
      () => JSON.parse(localStorage.getItem('sdk-calls')!) as string[],
    )
    expect(callsAfter.filter((method) => method === 'sdk.check').length).toBeGreaterThan(
      callsBefore.filter((method) => method === 'sdk.check').length,
    )
    expect(callsAfter.filter((method) => method === 'export.start')).toHaveLength(1)
    await expect(page.getByTestId('close-capture')).toBeDisabled()
    await page.getByTestId('停止采集').click()
    await page.getByTestId('close-capture').click()
    await expect(dialog).toHaveCount(0)
  })
}

test('SDK stays manageable without a selected game until deleted', async ({ page }) => {
  await page.goto('/settings?mock=1')
  await openGameSettings(page)
  await page.getByTestId('sdk-prepare').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('已就绪')
  await page.locator('#game-path').fill('')
  await page.locator('#game-path').blur()
  await expect(page.getByTestId('game-channel')).toHaveText('未识别')
  await expect(page.getByTestId('sdk-settings')).toBeVisible()
  await page.getByTestId('sdk-delete').click()
  await expect(page.getByTestId('sdk-delete-confirmation')).toContainText(
    '游戏文件、登录配置和账号档案将保留',
  )
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.getByTestId('sdk-delete-confirm').click()
  await expect(page.getByTestId('sdk-settings')).toHaveCount(0)
})

test('official channel checks the local environment and allows offline deletion', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let receive: (event: { data: unknown }) => void
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof receive) => {
            receive = callback
          },
          postMessage: ({ id, method }: { id: string; method: string }) => {
            let result: unknown = null
            if (method === 'settings.get')
              result = { gamePath: 'C:/Official/Game.exe', language: 'zh-CN' }
            if (method === 'state.get') result = { stage: 'ready', busy: false, error: null }
            if (method === 'game.quality')
              result = { selected: 'hd', localTiers: ['hd'], wegame: false }
            if (method === 'sdk.hasFiles') result = localStorage.getItem('local-sdk') === '1'
            if (method === 'sdk.delete') localStorage.removeItem('local-sdk')
            if (method === 'sdk.check') {
              localStorage.setItem('sdk-network-called', '1')
              queueMicrotask(() => receive({ data: { id, error: 'Network unavailable' } }))
              return
            }
            queueMicrotask(() => receive({ data: { id, result } }))
          },
        },
      },
    })
  })
  await page.goto('/settings')
  await openGameSettings(page)
  await expect(page.getByTestId('game-channel')).toHaveText('国服')
  await expect(page.getByTestId('sdk-state')).toHaveText('检查失败')
  expect(await page.evaluate(() => localStorage.getItem('sdk-network-called'))).toBe('1')
  await page.evaluate(() => localStorage.setItem('local-sdk', '1'))
  await page.reload()
  await openGameSettings(page)
  await expect(page.getByTestId('sdk-state')).toHaveText('检查失败')
  await page.getByTestId('sdk-delete').click()
  await page.getByTestId('sdk-delete-confirm').click()
  await expect(page.getByTestId('sdk-delete')).toHaveCount(0)
  await expect(page.getByTestId('sdk-check')).toBeVisible()
})
