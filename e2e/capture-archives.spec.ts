import { expect, test, type Page } from '@playwright/test'
import { seedAccount } from './catalog-helpers.ts'
import { revealArchiveActions } from './select-helpers.ts'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let listener: (event: { data: unknown }) => void
    let state: any = { stage: 'ready', busy: false, error: null, history: [] }
    const records: Record<string, unknown> = {}
    const emit = () => listener({ data: { event: 'state', data: state } })
    window.addEventListener('capture-state', (event) => {
      state = { ...state, ...(event as CustomEvent).detail }
      emit()
    })
    window.addEventListener('capture-result', (event) => {
      if (window.__WUWA_TAURI__) return
      const data = (event as CustomEvent).detail
      records['uid:' + data.uid] = data
      state = {
        ...state,
        stage: 'completed',
        busy: false,
        history: [
          {
            id: crypto.randomUUID(),
            uid: data.uid,
            exportedAt: data.capturedAt,
            totalCount: data.count,
            completedCount: data.completedCount,
            starCount: data.starCount,
          },
        ],
      }
      emit()
    })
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
                quality: 'auto',
              }
            if (message.method === 'state.get') result = state
            if (message.method === 'zoom.get') result = 100
            if (message.method === 'update.check') result = { status: 'checked', release: null }
            if (message.method === 'game.quality')
              result = { selected: 'hd', localTiers: ['hd'], wegame: false }
            if (message.method === 'archives.read') result = JSON.stringify(records)
            const recovery = sessionStorage.getItem('questPath')
            if (recovery) {
              const gamePath = 'D:/Games/Wuthering Waves.exe'
              if (message.method === 'game.detect' && recovery === 'detect') result = gamePath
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
            if (message.method === 'export.start') {
              state = { ...state, stage: 'reading', busy: true }
              queueMicrotask(emit)
            }
            if (message.method === 'export.cancel') {
              state = { ...state, stage: 'cancelled', busy: false }
              queueMicrotask(emit)
            }
            queueMicrotask(() => listener({ data: { id: message.id, result } }))
          },
        },
      },
    })
  })
})

const account = (uid: string | null, finished: boolean, capturedAt = '2026-01-01T00:00:00Z') => ({
  schemaVersion: 3 as const,
  kind: 'account-progress' as const,
  complete: true as const,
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
        'game.detect',
        'game.choose',
        'settings.save',
        'quest.localRead',
        'export.start',
        'sdk.prepare',
      ].includes(method),
    )
    expect(actions).toEqual([
      'game.detect',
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
  await expect(dialog).toContainText('建议先登录游戏')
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

test('capture prevents closing until explicit cancel stops it', async ({ page }, info) => {
  await page.goto('/achievement/export?mock=1')
  await expect(page).toHaveURL('/achievement?mock=1')
  await expect(page.getByTestId('app-navigation').locator('a')).toHaveCount(5)
  const trigger = page.getByTestId('capture-open')
  await expect(page.locator('.topbar input[type=file]')).toHaveCount(0)
  await trigger.click()
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('calls')!))).not.toContain(
    'export.start',
  )
  await page.getByTestId('开始采集').click()
  await expect(trigger).toHaveAttribute('data-running', 'true')
  await expect(page.getByTestId('app-nav-achievements').locator('svg')).toHaveAttribute(
    'data-icon',
    'achievement-tab',
  )
  await expect(trigger.locator('svg')).toHaveAttribute('data-icon', 'scan')
  await expect(page.getByTestId('app-navigation').locator('.animate-spin')).toHaveCount(0)
  await expect(page.getByTestId('capture-dialog').locator('.animate-spin')).toBeVisible()
  await page.screenshot({ path: info.outputPath('capture-running.png') })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
  await expect(page.getByTestId('close-capture')).toBeDisabled()
  await expect(page.getByText('关闭此窗口后，采集仍会继续')).toHaveCount(0)
  await expect(page.getByText('后台继续', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('calls')!))).not.toContain(
    'export.cancel',
  )
  await expect(page.getByTestId('停止采集')).toBeEnabled()
  await page.getByTestId('停止采集').click()
  await expect(trigger).toHaveAttribute('data-running', 'false')
  await expect(page.getByTestId('开始采集')).toBeEnabled()
  await expect(page.getByTestId('close-capture')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('capture-dialog')).toHaveCount(0)
})

test('completed capture replaces the matching archive while preserving default and other accounts', async ({
  page,
}) => {
  await page.goto('/achievement')
  for (const uid of [null, '22222', '12345']) {
    await seedAccount(page, account(uid, true, '2027-01-01T00:00:00Z'))
    await expect(page.getByTestId('账号档案')).toHaveAttribute(
      'data-value',
      uid ? 'uid:' + uid : 'default',
    )
    await expect(page.getByTestId('账号档案')).toBeEnabled()
  }
  await page.getByTestId('capture-open').click()
  await page.getByTestId('开始采集').click()
  await expect(page.getByTestId('close-capture')).toBeDisabled()
  await page.evaluate(
    (data) => window.dispatchEvent(new CustomEvent('capture-result', { detail: data })),
    account('12345', false),
  )
  await expect(page.locator('.w-message')).toContainText('采集完成，档案已更新')
  await expect(page.getByTestId('capture-dialog')).toHaveCount(0)
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:12345')
  const records = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('wwbox-achievements')
      request.onsuccess = () => resolve(request.result)
    })
    const rows = await new Promise<any[]>((resolve) => {
      const request = db.transaction('accounts').objectStore('accounts').getAll()
      request.onsuccess = () => resolve(request.result)
    })
    db.close()
    return rows
  })
  expect(records).toHaveLength(3)
  expect(records.find((row) => row.uid === '12345').completedCount).toBe(0)
  expect(records.find((row) => row.uid === null).completedCount).toBe(1)
  expect(records.find((row) => row.uid === '22222').completedCount).toBe(1)
  await page.reload()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:12345')
  await expect(page.getByTestId('capture-open')).toHaveAttribute('data-running', 'false')
})

async function mockNativeArchives(page: Page) {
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
  await page.route('**/src/platform/tauri/host.ts*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      import { createMockHost } from '/src/platform/mock/host.ts';
      export async function createTauriHost(emit) {
        let state = { stage: 'ready', busy: false, error: null, history: [] };
        let records = JSON.parse(localStorage.getItem('native-records') || '{}');
        window.addEventListener('capture-result', ({ detail: data }) => {
          records['uid:' + data.uid] = data;
          localStorage.setItem('native-records', JSON.stringify(records));
          state = { ...state, stage: 'completed', history: [{ id: 'capture-1', uid: data.uid, exportedAt: data.capturedAt, totalCount: data.count, completedCount: data.completedCount }] };
          emit({ event: 'state', data: state });
        });
        return {
          ...createMockHost(emit),
          stateGet: async () => state,
          archivesRead: async () => {
            sessionStorage.setItem('native-reads', String(Number(sessionStorage.getItem('native-reads') || 0) + 1));
            return JSON.stringify(records);
          },
          archiveWrite: async () => { throw new Error('Native capture must not write the archive again'); },
        };
      }
    `,
    }),
  )
}

test('native capture selects the committed archive without writing it back', async ({ page }) => {
  await mockNativeArchives(page)
  await page.goto('/achievement')
  await expect(page.getByTestId('账号档案')).toBeEnabled()
  await page.getByTestId('app-nav-home').click()
  const reads = await page.evaluate(() => Number(sessionStorage.getItem('native-reads')))
  await page.evaluate(
    (data) => window.dispatchEvent(new CustomEvent('capture-result', { detail: data })),
    account('12345', false),
  )
  await expect(page.locator('.w-message')).toContainText('采集完成，档案已更新')
  expect(await page.evaluate(() => Number(sessionStorage.getItem('native-reads')))).toBe(reads + 1)
  await page.getByTestId('app-nav-achievements').click()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:12345')
  await page.reload()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:12345')
})

test('capture layout stays stable through stages and failure', async ({ page }) => {
  await page.goto('/achievement')
  await page.getByTestId('capture-open').click()
  await expect(page.getByTestId('开始采集')).toBeEnabled()
  const bounds = () =>
    page.getByTestId('capture-dialog').evaluate((element) => {
      const card = element.querySelector<HTMLElement>('.desktop-card')!
      const dialog = element as HTMLElement
      return [dialog.offsetTop, dialog.offsetHeight, card.offsetTop, card.offsetHeight]
    })
  const initial = await bounds()
  await page.getByTestId('开始采集').click()
  for (const stage of ['starting', 'login', 'reading', 'closing', 'stopping']) {
    await page.evaluate(
      (stage) =>
        window.dispatchEvent(
          new CustomEvent('capture-state', {
            detail: { stage, busy: true },
          }),
        ),
      stage,
    )
    await expect.poll(bounds).toEqual(initial)
  }
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('capture-state', {
        detail: { stage: 'failed', busy: false, error: 'Capture failed' },
      }),
    ),
  )
  await expect(page.locator('.w-message')).toContainText('Capture failed')
  await expect(page.getByTestId('close-capture')).toBeEnabled()
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
  expect(await bounds()).toEqual(initial)
})
