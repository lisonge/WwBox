import { expect, test, type Page } from '@playwright/test'
import type { ArchiveExportRequest } from '#src/platform/generated/bindings.ts'
import { revealArchiveActions, selectValue } from './select-helpers.ts'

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
          postMessage(message: { id: string; method: string }) {
            const calls = JSON.parse(sessionStorage.getItem('calls') ?? '[]')
            sessionStorage.setItem('calls', JSON.stringify([...calls, message.method]))
            let result: unknown = null
            if (message.method === 'settings.get')
              result = { gamePath: 'C:/Game.exe', language: 'zh-CN', quality: 'auto' }
            if (message.method === 'state.get') result = state
            if (message.method === 'zoom.get') result = 100
            if (message.method === 'update.check') result = { status: 'checked', release: null }
            if (message.method === 'game.quality')
              result = { selected: 'hd', localTiers: ['hd'], wegame: false }
            if (message.method === 'archives.read') result = JSON.stringify(records)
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
  await expect(page.getByTestId('app-navigation').locator('a')).toHaveCount(4)
  const trigger = page.getByTestId('capture-open')
  await expect(page.getByTestId('import-achievement-file')).toHaveCount(0)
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
    await page.getByTestId('导入成就 JSON 文件').setInputFiles({
      name: 'account.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(account(uid, true, '2027-01-01T00:00:00Z'))),
    })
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
  await page.route('**/src/platform/tauri-host.ts*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      import { createMockHost } from '/src/platform/mock-host.ts';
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
          archiveExport: request => window.exportArchive(request),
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

test('native archive export reports only confirmed saves and allows retry', async ({ page }) => {
  await mockNativeArchives(page)
  const snapshot = account('12345', true, '2026-01-02T12:34:56+08:00')
  await page.addInitScript((record) => {
    localStorage.setItem('native-records', JSON.stringify({ ['uid:' + record.uid]: record }))
  }, snapshot)
  const requests: ArchiveExportRequest[] = []
  let result = 'cancel'
  await page.exposeFunction('exportArchive', (request: ArchiveExportRequest) => {
    requests.push(request)
    if (result === 'error') throw new Error('Write failed')
    return result === 'saved'
  })
  const downloads: string[] = []
  page.on('download', (download) => downloads.push(download.suggestedFilename()))
  async function exportFile() {
    await revealArchiveActions(page)
    await page.getByTestId('export-achievement-file').click()
    await expect(page.locator('.archive-actions button').first()).toBeEnabled()
  }

  await page.goto('/achievement')
  await exportFile()
  expect(requests[0].fileName).toMatch(/^Wuthering-Waves-Achievement-unknown-.*\.json$/)
  expect(JSON.parse(requests[0].data).uid).toBeNull()
  await expect(page.locator('.w-message')).toHaveCount(0)

  await selectValue(page, page.getByTestId('账号档案'), 'uid:12345')
  result = 'error'
  await exportFile()
  await expect(page.locator('.w-message[data-type="error"]')).toHaveText('无法保存成就文件')
  result = 'saved'
  await exportFile()
  await expect(page.locator('.w-message[data-type="success"]')).toHaveText('成就文件已保存')
  expect(requests).toHaveLength(3)
  expect(requests[2].fileName).toBe('Wuthering-Waves-Achievement-12345-20260102-043456Z.json')
  expect(JSON.parse(requests[2].data)).toEqual(snapshot)
  expect(downloads).toEqual([])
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
