import { expect, test, type Page } from '@playwright/test'
import { revealArchiveActions } from './select-helpers.ts'
import type { GameInstall } from '#src/platform/generated/bindings.ts'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let listener: (event: { data: unknown }) => void
    Object.defineProperty(window, '__WUWA_TEST_HOST__', {
      value: {
        webview: {
          addEventListener: (_: string, callback: typeof listener) => {
            listener = callback
          },
          postMessage(message: { id: string; method: string; params?: { gamePath?: string } }) {
            const calls = JSON.parse(sessionStorage.getItem('calls') ?? '[]')
            sessionStorage.setItem('calls', JSON.stringify([...calls, message.method]))
            let result: unknown = null
            if (message.method === 'settings.get')
              result = {
                gamePath: sessionStorage.getItem('questPath') ? '' : 'C:/Game.exe',
                language: 'zh-CN',
              }
            if (message.method === 'state.get') result = { busy: false }
            if (message.method === 'zoom.get') result = 100
            if (message.method === 'update.check') result = { status: 'checked', release: null }
            const channel = sessionStorage.getItem('questChannel') || 'official'
            if (message.method === 'game.channel') result = channel
            if (message.method === 'game.detectAll') result = []
            if (message.method === 'archives.read') result = JSON.stringify({})
            const recovery = sessionStorage.getItem('questPath')
            if (recovery) {
              const gamePath = 'D:/Games/Wuthering Waves.exe'
              if (message.method === 'game.detectAll' && recovery === 'detect')
                result = [{ path: gamePath, channel }]
              if (message.method === 'game.choose' && recovery === 'choose') result = gamePath
              if (message.method === 'settings.save' && message.params?.gamePath === gamePath)
                result = message.params
              if (message.method === 'quest.localRead' && message.params?.gamePath === gamePath)
                result = {
                  status: 'ready',
                  uid: '123456789',
                  capturedAt: '2027-01-01T00:00:00Z',
                  finishedQuestIds: [164750000],
                  ...JSON.parse(sessionStorage.getItem('localQuests') ?? '{}'),
                }
            }
            queueMicrotask(() => listener({ data: { id: message.id, result } }))
          },
        },
      },
    })
  })
})

const account = (uid: string | null, finished: boolean, capturedAt = '2026-01-01T00:00:00Z') => ({
  schemaVersion: 3,
  kind: 'account-progress',
  complete: true,
  uid,
  capturedAt,
  resourceFingerprint: 'test',
  count: 1,
  completedCount: Number(finished),
  starCount: finished ? 5 : 0,
  groupStates: [],
  achievements: [
    {
      id: 100101,
      previousId: 0,
      nextId: 0,
      currentProgress: Number(finished),
      maxProgress: 1,
      hasGetReward: finished,
      finishTimeRaw: finished ? 1 : null,
    },
  ],
})

for (const recovery of ['detect', 'choose', 'cancel']) {
  test('quest capture path recovery: ' + recovery, async ({ page }) => {
    await page.addInitScript((value) => sessionStorage.setItem('questPath', value), recovery)
    await page.goto('/quest')
    await page.getByTestId('capture-open').click()
    const dialog = page.getByTestId('quest-capture-dialog')
    const start = page.getByTestId('quest-capture-start')
    const path = dialog.locator('#game-path')
    await expect(path).toBeEnabled()
    if (recovery !== 'detect') {
      await expect(path).toHaveValue('')
      await dialog.getByTestId('打开系统文件选择器').click()
    }
    if (recovery === 'cancel') {
      await expect(path).toHaveValue('')
      await expect(dialog).toBeVisible()
      await start.click()
      await expect(page.getByText('请选择 Wuthering Waves.exe')).toBeVisible()
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
    } else {
      await expect(path).toHaveValue('D:/Games/Wuthering Waves.exe')
      expect(await page.evaluate(() => sessionStorage.getItem('calls'))).not.toContain(
        'quest.localRead',
      )
      await start.click()
    }
    await expect(dialog).toBeHidden()
    const calls: string[] = await page.evaluate(() => JSON.parse(sessionStorage.getItem('calls')!))
    const actions = calls.filter((method) =>
      [
        'game.detectAll',
        'game.choose',
        'settings.save',
        'quest.localRead',
        'achievement.networkRead',
      ].includes(method),
    )
    expect(actions).toEqual([
      'game.detectAll',
      ...(recovery === 'detect' ? [] : ['game.choose']),
      ...(recovery === 'cancel' ? [] : ['settings.save', 'quest.localRead']),
    ])
    await expect(page.getByTestId('quest-account')).toHaveAttribute(
      'data-value',
      recovery === 'cancel' ? 'default' : 'uid:123456789',
    )
  })
}

test('quest capture accepts a pasted path and retries in the same dialog after a conflict', async ({
  page,
}) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('questPath', 'paste')
    sessionStorage.setItem('questChannel', 'globalSteam')
    sessionStorage.setItem('localQuests', JSON.stringify({ status: 'conflict' }))
  })
  await page.goto('/quest')
  await page.getByTestId('capture-open').click()
  const dialog = page.getByTestId('quest-capture-dialog')
  const path = dialog.locator('#game-path')
  const start = page.getByTestId('quest-capture-start')
  await path.fill('"D:/Games/Wuthering Waves.exe"')
  await start.click()
  await expect(page.getByText(/账号或任务记录不一致/)).toBeVisible()
  await expect(dialog.getByTestId('game-channel')).toHaveText('国际服（Steam）')
  await expect(page.getByTestId('quest-older-dialog')).toHaveCount(0)
  await expect(path).toHaveValue('D:/Games/Wuthering Waves.exe')
  await expect(page.getByTestId('quest-account')).toHaveAttribute('data-value', 'default')
  await page.evaluate(() => sessionStorage.removeItem('localQuests'))
  await start.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('quest-account')).toHaveAttribute('data-value', 'uid:123456789')
})

test('quest capture compares game timestamps per UID and keeps newer progress', async ({
  page,
}) => {
  await page.goto('/quest')
  const button = page.getByTestId('capture-open')
  const count = page.getByTestId('quest-navigation').locator('.nav-count')
  const account = page.getByTestId('quest-account')
  async function capture(
    uid: string,
    capturedAt: string,
    finishedQuestIds: number[],
    older = false,
  ) {
    await page.evaluate(
      (record) => {
        sessionStorage.setItem('questPath', 'detect')
        sessionStorage.setItem('localQuests', JSON.stringify(record))
      },
      { uid, capturedAt, finishedQuestIds },
    )
    await button.click()
    await page.getByTestId('quest-capture-start').click()
    await expect(page.getByTestId('quest-capture-dialog')).toBeVisible({ visible: older })
  }
  const one = [239850000, 256850002]
  const two = [...one, 164750000, 194750002]
  await capture('123', '2026-01-01T00:00:00.000Z', two)
  await expect(count).toHaveText('2/499')
  await capture('123', '2026-01-01T07:59:59.999+08:00', one, true)
  const prompt = page.getByTestId('quest-older-dialog')
  await expect(prompt).toContainText('本地游戏记录早于 UID 123 的已有存档')
  await expect(prompt).toContainText('进入游戏世界后重新采集')
  await expect(prompt).toContainText('覆盖可能导致部分任务进度回退')
  await page.keyboard.press('Escape')
  await expect(prompt).toBeHidden()
  await expect(page.getByTestId('quest-capture-start')).toBeEnabled()
  await expect(page.getByTestId('quest-capture-dialog')).toBeVisible()
  await page.reload()
  await expect(count).toHaveText('2/499')
  await capture('456', '2025-01-01T00:00:00Z', one)
  await expect(account).toHaveAttribute('data-value', 'uid:456')
  await capture('123', '2026-01-01T08:00:00+08:00', one)
  await expect(account).toHaveAttribute('data-value', 'uid:123')
  await expect(count).toHaveText('1/499')
  await capture('123', '2026-01-01T00:00:00.001Z', two)
  await expect(count).toHaveText('2/499')
})

test('older quest capture can be retried or explicitly saved with manual completions', async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('questPath', 'detect'))
  await page.goto('/quest')
  const open = page.getByTestId('capture-open')
  const dialog = page.getByTestId('quest-capture-dialog')
  const start = page.getByTestId('quest-capture-start')
  const prompt = page.getByTestId('quest-older-dialog')
  const count = page.getByTestId('quest-navigation').locator('.nav-count')
  const two = [239850000, 256850002, 164750000, 194750002]
  const one = [239850000, 256850002]
  const record = (capturedAt: string, finishedQuestIds: number[]) =>
    page.evaluate((data) => sessionStorage.setItem('localQuests', JSON.stringify(data)), {
      capturedAt,
      finishedQuestIds,
    })

  await record('2026-02-01T00:00:00Z', two)
  await open.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('capture-hint')).toHaveCount(0)
  await start.click()
  await expect(count).toHaveText('2/499')
  await page.locator('[data-quest-id] input').first().check()
  await expect(count).toHaveText('3/499')

  await record('2025-01-01T00:00:00Z', one)
  await open.click()
  await start.click()
  await expect(prompt).toContainText(/已有存档2026.*3本次采集202[45].*2/)
  await page.getByTestId('quest-capture-back').click()
  await expect(dialog.locator('#game-path')).toHaveValue('D:/Games/Wuthering Waves.exe')
  await expect(count).toHaveText('3/499')

  await record('2027-02-01T00:00:00Z', two)
  await start.click()
  await expect(dialog).toBeHidden()
  await record('2026-02-01T00:00:00Z', one)
  await open.click()
  await start.click()
  await expect(prompt).toContainText(/已有存档2027.*3本次采集2026.*2/)
  // Confirm exactly the record previewed, even if the game has since written another one.
  await record('2028-02-01T00:00:00Z', two)
  await page.getByTestId('quest-capture-overwrite').click()
  await expect(prompt).toBeHidden()
  await expect(dialog).toBeHidden()
  await expect(count).toHaveText('2/499')
  await page.reload()
  await expect(count).toHaveText('2/499')
  await expect(page.getByTestId('quest-account')).toContainText('123456789')
})

test('desktop achievement shares use the public site', async ({ page }) => {
  await page.goto('/achievement')
  await expect(page.getByTestId('capture-open')).toBeVisible()
  await revealArchiveActions(page)
  await page.getByTestId('share-achievements').click()
  await expect(page.getByTestId('achievement-share-dialog').locator('a')).toHaveAttribute(
    'href',
    'https://ww.songe.li/achievement/s/1.EAAAA',
  )
})

async function mockNativeArchives(page: Page, installs?: GameInstall[]) {
  await page.addInitScript(() => {
    window.__WUWA_TAURI__ = true
    window.__WUWA_SETTINGS__ = { gamePath: '', language: 'zh-CN', theme: 'auto' }
    window.__WUWA_HOST__ = {
      nativeVersion: '0.1.0',
      frontendVersion: '0.1.0',
      protocolMajor: 3,
      capabilities: {},
      updatesConfigured: false,
      nativeInstallAllowed: true,
      systemLanguage: 'zh-CN',
    }
  })
  // Keep the real Tauri error mapping and mock the generated command responses.
  await page.route('**/src/platform/generated/bindings.ts*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      import { createMockHost } from '/src/platform/mock/host.ts';
      export const PROTOCOL_MAJOR = 3
      const event = { listen: async () => () => {} }
      export const events = { stateChanged: event, zoomChanged: event, updateDownloadChanged: event }
      function handlers() {
        const mock = createMockHost(() => {}, true)
        const installs = ${JSON.stringify(installs)}
        return {
          ...mock,
          gameDetectAll: async () => installs ?? mock.gameDetectAll(),
          gameChannel: async (request) =>
            installs?.find(i => i.path === request.gamePath)?.channel ?? mock.gameChannel(request),
          diagnosticsExport: async () => {
            sessionStorage.setItem('log-exports', String(Number(sessionStorage.getItem('log-exports')) + 1))
            const result = sessionStorage.getItem('log-result')
            if (result === 'empty') throw { code: 'diagnosticsEmpty' }
            if (result === 'save') {
              await new Promise(resolve => window.addEventListener('finish-export', resolve, { once: true }))
              return 'C:/wwbox-log.zip'
            }
            return null
          },
          achievementNetworkRead: async (request) => {
            const code = sessionStorage.getItem('capture-error')
            if (code) {
              sessionStorage.setItem('rejected-path', request.gamePath)
              throw { code }
            }
            sessionStorage.setItem('capture-reads', String(Number(sessionStorage.getItem('capture-reads')) + 1))
            sessionStorage.setItem('capture-path', request.gamePath)
            await new Promise(resolve => window.addEventListener('finish-read', resolve, { once: true }))
            if (sessionStorage.getItem('read-error')) throw new Error('Read failed')
            return mock.achievementNetworkRead(request)
          },
          archivesRead: async () => localStorage.getItem('native-records') || '{}',
          archiveWrite: async (raw) => {
            const data = JSON.parse(raw)
            const records = JSON.parse(localStorage.getItem('native-records') || '{}')
            records['uid:' + data.uid] = data
            localStorage.setItem('native-records', JSON.stringify(records))
          },
        }
      }
      export const commands = Object.fromEntries(Object.entries(handlers()).map(([key, run]) => [
        key, async (...args) => {
          try { return { status: 'ok', data: await run(...args) } }
          catch (error) {
            if (error instanceof Error) throw error
            return { status: 'error', error }
          }
        }
      ]))
    `,
    }),
  )
}

test('settings opens log feedback before saving and supports cancel, retry and success', async ({
  page,
}) => {
  await mockNativeArchives(page)
  await page.goto('/settings')
  await page.getByTestId('logs-export-open').click()
  const dialog = page.getByTestId('logs-export-dialog')
  const save = dialog.getByTestId('logs-export-save')
  const exports = () => page.evaluate(() => sessionStorage.getItem('log-exports'))
  await expect(dialog).toContainText('最近 7 天')
  await expect(dialog).not.toContainText('国际服')
  await expect(dialog.getByText('GitHub Issues')).toHaveAttribute(
    'href',
    'https://github.com/lisonge/WwBox/issues',
  )
  await expect(dialog.getByTestId('logs-qq-group')).toBeVisible()
  expect(await exports()).toBeNull()

  await save.click()
  await expect.poll(exports).toBe('1')
  await expect(save).toBeEnabled()
  await expect(page.locator('.w-message')).toHaveCount(0)
  await page.evaluate(() => sessionStorage.setItem('log-result', 'empty'))
  await save.click()
  await expect(dialog.locator('.w-message')).toHaveText('暂无可导出的日志')
  await dialog.locator('.w-message-close').click()
  await page.evaluate(() => sessionStorage.setItem('log-result', 'save'))
  await save.click()
  await expect(save).toBeDisabled()
  await expect(save).toHaveAttribute('data-busy', 'visible')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-export')))
  await expect(dialog.locator('.w-message')).toHaveText('日志已导出')
  await expect(save).toBeEnabled()
  expect(await exports()).toBe('3')
  await dialog.locator('.w-dialog-header button').click()
  await expect(dialog).toBeHidden()
})

test('log feedback shows the QQ code and copies the group number without closing the dialog', async ({
  page,
  isMobile,
}) => {
  await mockNativeArchives(page)
  await page.goto('/settings')
  await page.getByTestId('logs-export-open').click()
  const dialog = page.getByTestId('logs-export-dialog')
  const trigger = dialog.getByTestId('logs-qq-group')
  const panel = dialog.getByTestId('qq-group-popover')
  if (isMobile) await trigger.tap()
  else await trigger.hover()
  await expect(panel.locator('canvas')).toBeInViewport({ ratio: 1 })
  await expect(panel.getByTestId('qq-group-join')).toHaveAttribute(
    'href',
    'https://qm.qq.com/q/UR95nWFDAO',
  )
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (value) => sessionStorage.setItem('copied', value)
  })
  await panel.getByTestId('qq-group-number').click()
  await expect(dialog.locator('.w-message')).toHaveText('已复制群号')
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe('964266906')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('logs-export-save')).toBeEnabled()
})

async function checkGlobalDiagnostics(page: Page) {
  const dialog = page.getByTestId('logs-export-dialog')
  await expect(dialog).toContainText('暂不支持采集国际服成就')
  await expect(dialog.getByTestId('logs-export-save')).toBeEnabled()
  await expect(page.locator('.w-message')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('capture-start')).toBeEnabled()
}

test('only manual detection reports missing installations and keeps the existing path', async ({
  page,
}) => {
  await mockNativeArchives(page, [])
  await page.goto('/achievement')
  await page.getByTestId('capture-open').click()
  const path = page.locator('#game-path')
  await expect(path).toBeEnabled()
  await expect(page.locator('.w-message')).toHaveCount(0)
  await path.fill('D:/Old/Wuthering Waves.exe')
  await page.getByTestId('自动检测游戏安装路径').click()
  await expect(page.locator('.w-message')).toContainText('未检测到游戏')
  await expect(path).toHaveValue('D:/Old/Wuthering Waves.exe')
  await expect(page.getByTestId('game-install-dialog')).toHaveCount(0)
})

test('multiple installs require confirmation and keep the saved choice on reopen or cancel', async ({
  page,
}) => {
  const steam =
    'D:/SteamLibrary/steamapps/common/Wuthering Waves/Wuthering Waves Game/Wuthering Waves.exe'
  await mockNativeArchives(page, [
    { path: steam, channel: 'globalSteam' },
    { path: steam.toLowerCase().replaceAll('/', '\\'), channel: 'globalSteam' },
    { path: 'D:/Kuro/Wuthering Waves.exe', channel: 'official' },
    { path: 'E:/Kuro/Wuthering Waves.exe', channel: 'official' },
  ])
  await page.goto('/achievement')
  const open = page.getByTestId('capture-open')
  const dialog = page.getByTestId('game-install-dialog')
  const confirm = dialog.getByTestId('game-install-confirm')
  const choice = dialog.getByTestId('game-install-globalSteam')
  const path = page.locator('#game-path')
  const detect = page.getByTestId('自动检测游戏安装路径')
  await open.click()
  await expect(dialog).toBeVisible()
  await expect(confirm).toHaveText('确定')
  await expect(confirm).toBeDisabled()
  await expect(dialog.getByTestId('game-install-official')).toHaveCount(2)
  const fullPath = choice.getByTestId('game-install-path')
  await expect(fullPath).toHaveText(steam)
  expect(
    await fullPath.evaluate(
      (el) =>
        el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) &&
        el.scrollWidth <= el.clientWidth,
    ),
  ).toBe(true)
  await choice.click()
  await expect(path).toHaveValue('')
  await confirm.click()
  await expect(dialog).toBeHidden()
  await expect(path).toHaveValue(steam)
  await expect(page.getByTestId('game-channel')).toHaveText('国际服（Steam）')
  await expect(page.locator('.w-message')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('capture-dialog')).toBeHidden()
  await open.click()
  await expect(detect).toBeEnabled()
  await expect(dialog).toBeHidden()
  await detect.click()
  await expect(choice).toHaveAttribute('data-current', 'true')
  await expect(choice).toHaveAttribute('data-selected', 'true')
  await dialog.getByTestId('game-install-official').last().click()
  await dialog.getByText('取消').click()
  await expect(dialog).toBeHidden()
  await expect(path).toHaveValue(steam)
  await page.evaluate(() => sessionStorage.setItem('capture-error', 'globalUnsupported'))
  await page.getByTestId('capture-start').click()
  await page.getByTestId('logs-export-save').click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('log-exports'))).toBe('1')
  await checkGlobalDiagnostics(page)
  expect(await page.evaluate(() => sessionStorage.getItem('rejected-path'))).toBe(steam)
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('capture-reads'))).toBeNull()
})

test('settings and capture share the installation and block global achievement reads', async ({
  page,
}) => {
  const installs: GameInstall[] = [
    { path: 'D:/Epic/Wuthering Waves.exe', channel: 'globalEpic' },
    { path: 'D:/Global/Wuthering Waves.exe', channel: 'globalOfficial' },
    { path: 'D:/Other/Wuthering Waves.exe', channel: 'global' },
  ]
  await mockNativeArchives(page, installs)
  await page.goto('/settings')
  const detect = page.getByTestId('自动检测游戏安装路径')
  const dialog = page.getByTestId('game-install-dialog')
  await detect.click()
  await page.getByTestId('game-install-globalOfficial').click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator('#game-path')).toHaveValue('')
  await detect.click()
  await page.getByTestId('game-install-globalEpic').click()
  await page.getByTestId('game-install-confirm').click()
  await expect(page.getByTestId('game-channel')).toHaveText('国际服（Epic）')
  await page.getByTestId('app-nav-achievements').click()
  await page.getByTestId('capture-open').click()
  await page.evaluate(() => sessionStorage.setItem('capture-error', 'globalUnsupported'))
  for (const [i, label] of ['国际服（Epic）', '国际服（官方）', '国际服'].entries()) {
    if (i > 0) await page.locator('#game-path').fill(installs[i].path)
    await page.getByTestId('capture-start').click()
    await expect(page.getByTestId('game-channel')).toHaveText(label)
    await checkGlobalDiagnostics(page)
    expect(await page.evaluate(() => sessionStorage.getItem('rejected-path'))).toBe(
      installs[i].path,
    )
  }
  expect(await page.evaluate(() => sessionStorage.getItem('capture-reads'))).toBeNull()
  await page.keyboard.press('Escape')
  await page.getByTestId('app-nav-settings').click()
  await page.getByTestId('logs-export-open').click()
  await expect(page.getByTestId('logs-export-dialog')).not.toContainText('国际服')
})

test('achievement capture uses the host verdict even when the displayed channel is official', async ({
  page,
}) => {
  const path = 'D:/Kuro/Wuthering Waves.exe'
  await mockNativeArchives(page, [{ path, channel: 'official' }])
  await page.goto('/achievement')
  await page.getByTestId('capture-open').click()
  const start = page.getByTestId('capture-start')
  for (const [code, message] of [
    ['unknownGameChannel', '无法识别游戏渠道，请检查游戏安装路径后重试'],
    ['globalUnsupported', '暂不支持采集国际服成就'],
    ['gameRunning', '游戏仍在运行，请先关闭游戏再采集成就'],
  ]) {
    await page.evaluate((code) => sessionStorage.setItem('capture-error', code), code)
    await start.click()
    if (code === 'globalUnsupported') {
      await checkGlobalDiagnostics(page)
    } else {
      await expect(page.locator('.w-message')).toHaveText(message)
      await page.locator('.w-message-close').click()
      await expect(page.locator('.w-message')).toHaveCount(0)
    }
    await expect(start).toBeEnabled()
    await expect(page.locator('#game-path')).toHaveValue(path)
  }
  expect(await page.evaluate(() => localStorage.getItem('native-records'))).toBeNull()
})

test('capture locks immediately and only shows loading for a slow read', async ({ page }) => {
  await mockNativeArchives(page)
  await page.clock.install()
  await page.goto('/achievement')
  await page.getByTestId('capture-open').click()
  const dialog = page.getByTestId('capture-dialog')
  const start = dialog.getByTestId('capture-start')
  const path = dialog.locator('#game-path')
  const close = dialog.locator('.w-dialog-header button')
  const icon = start.locator('svg')
  await expect(path).toHaveValue(/Wuthering Waves\.exe$/)
  await expect(start).toBeEnabled()
  await start.hover()
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000))
  const background = await start.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
    return getComputedStyle(el).backgroundColor
  })
  await page.evaluate(() => sessionStorage.setItem('read-error', '1'))
  const finish = () => page.evaluate(() => window.dispatchEvent(new Event('finish-read')))
  const reads = () => page.evaluate(() => sessionStorage.getItem('capture-reads'))

  await start.click()
  await expect.poll(reads).toBe('1')
  await page.clock.fastForward(100)
  for (const control of [start, path, close]) {
    await expect(control).toBeDisabled()
    await expect(control).toHaveCSS('opacity', '1')
  }
  await expect(start).toHaveCSS('background-color', background)
  await expect(icon).toHaveAttribute('data-icon', 'play')
  await start.evaluate((el) => (el as HTMLButtonElement).click())
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  expect(await reads()).toBe('1')
  await finish()
  await expect(page.locator('.w-message')).toContainText('Read failed')
  await expect(start).toBeEnabled()

  await start.click()
  await expect.poll(reads).toBe('2')
  await page.clock.fastForward(150)
  await expect(icon).toHaveAttribute('data-icon', 'play')
  await page.clock.fastForward(100)
  await expect(start.locator('[data-icon="loader-circle"]')).toHaveCSS('opacity', '1')
  await expect(start).toHaveCSS('opacity', '0.4')
  await expect(path).toHaveCSS('opacity', '0.55')
  await finish()
  await expect(start).toBeEnabled()
  await expect(icon).toHaveAttribute('data-icon', 'play')
  await expect(path).toBeEnabled()
  await expect(close).toBeEnabled()
})

test('capture reads the selected path, locks the dialog and replaces only the matching archive', async ({
  page,
}) => {
  await mockNativeArchives(page)
  await page.addInitScript(
    (records) => {
      if (!localStorage.getItem('native-records'))
        localStorage.setItem('native-records', JSON.stringify(records))
    },
    {
      default: account(null, true),
      'uid:22222': account('22222', true),
      'uid:123456789': account('123456789', false),
    },
  )
  await page.goto('/achievement')
  await page.getByTestId('capture-open').click()
  const dialog = page.getByTestId('capture-dialog')
  const path = dialog.locator('#game-path')
  await expect(path).toHaveValue(/Wuthering Waves\.exe$/)
  const start = page.getByTestId('capture-start')
  await start.click()
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('capture-path')))
    .toBe(await path.inputValue())
  await expect(path).toBeDisabled()
  await expect(start).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('finish-read')))
  await expect(page.locator('.w-message')).toContainText('采集完成，档案已更新')
  await expect(dialog).toBeHidden()
  const records = await page.evaluate(() => JSON.parse(localStorage.getItem('native-records')!))
  expect(records.default).toEqual(account(null, true))
  expect(records['uid:22222']).toEqual(account('22222', true))
  expect(records['uid:123456789'].resourceFingerprint).toBe('preview')
  await page.reload()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:123456789')
})

test('confirming an older achievement capture commits the preview without a second read', async ({
  page,
}) => {
  await mockNativeArchives(page)
  const original = account('123456789', false, '2099-01-01T00:00:00Z')
  await page.addInitScript((data) => {
    localStorage.setItem('native-records', JSON.stringify({ 'uid:123456789': data }))
  }, original)
  await page.goto('/achievement')
  await page.getByTestId('capture-open').click()
  await page.getByTestId('capture-start').click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('capture-reads'))).toBe('1')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-read')))
  await expect(page.getByTestId('capture-overwrite-dialog')).toBeVisible()
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('native-records')!)['uid:123456789'])
  expect(await saved()).toEqual(original)
  await page.getByTestId('capture-overwrite').click()
  await expect(page.getByTestId('capture-dialog')).toBeHidden()
  expect(await page.evaluate(() => sessionStorage.getItem('capture-reads'))).toBe('1')
  expect((await saved()).resourceFingerprint).toBe('preview')
})

test('failed capture leaves archives unchanged and allows retry', async ({ page }) => {
  await mockNativeArchives(page)
  await page.goto('/achievement')
  await page.evaluate(() => sessionStorage.setItem('read-error', '1'))
  await page.getByTestId('capture-open').click()
  const start = page.getByTestId('capture-start')
  await start.click()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('capture-path'))).toBeTruthy()
  await page.evaluate(() => window.dispatchEvent(new Event('finish-read')))
  await expect(page.locator('.w-message')).toContainText('Read failed')
  await expect(start).toBeEnabled()
  expect(await page.evaluate(() => localStorage.getItem('native-records'))).toBeNull()
})
