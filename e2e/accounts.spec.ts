import { revealArchiveActions } from './select-helpers.ts'
import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { accountFixture, disableFilePickers, readPreviewResponse } from './catalog-helpers.ts'
import { selectValue, expectOptions } from './select-helpers.ts'
import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('legacy full exports and numeric account UIDs are rejected', async ({ page }) => {
  await page.goto('/achievement')
  const catalog = await readPreviewResponse(await page.request.get(catalogMetadata.url))
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'default')
  for (const payload of [catalog, { ...accountFixture(catalog), uid: 10001 }]) {
    await page.getByTestId('导入成就 JSON 文件').setInputFiles({
      name: 'unsupported.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(payload)),
    })
    await expect(page.locator('.w-message[data-type="error"]').last()).toBeVisible()
    await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'default')
  }
})

test('compact account uses the same cached PNG as the public catalog', async ({ page }) => {
  const path = catalogMetadata.url
  const catalog = await readPreviewResponse(await page.request.get(path))
  const item = catalog.achievements.find((entry) => entry.astrite > 0)!
  let downloads = 0
  await page.route('**' + path, (route) => {
    downloads++
    return route.continue()
  })
  await page.goto('/achievement')
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', String(catalog.count))
  await page.getByTestId('导入成就 JSON 文件').setInputFiles({
    name: 'achievements.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        schemaVersion: 3,
        kind: 'account-progress',
        complete: true,
        uid: '10001',
        capturedAt: '2020-01-02T00:00:00Z',
        resourceFingerprint: 'test',
        count: 1,
        completedCount: 1,
        starCount: item.astrite,
        groupStates: [{ id: item.groupId, unlocked: true }],
        achievements: [
          {
            id: item.id,
            previousId: item.previousId,
            nextId: item.nextId,
            currentProgress: 1,
            maxProgress: 1,
            hasGetReward: true,
            finishTimeRaw: null,
          },
        ],
      }),
    ),
  })
  await expect(page.getByTestId('completed-astrite')).toHaveText(String(item.astrite))
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:10001')
  expect(downloads).toBe(1)
  await page.route('**' + path, (route) => route.abort())
  await page.reload()
  await expect(page.getByTestId('completed-astrite')).toHaveText(String(item.astrite))
})

test('UID archives replace matching accounts and anonymous imports share the default account', async ({
  page,
}) => {
  await page.goto('/achievement')
  const data = await readPreviewResponse(await page.request.get(catalogMetadata.url))
  async function upload(uid: string | null, stars: number, capturedAt: string) {
    await page.getByTestId('导入成就 JSON 文件').setInputFiles({
      name: 'achievements.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify(
          accountFixture({
            ...data,
            uid,
            capturedAt,
            starCount: stars,
            achievements: data.achievements.map((a, i) => ({
              ...a,
              status: i < stars ? 'completed' : 'in_progress',
            })),
          }),
        ),
      ),
    })
    await expect(page.getByTestId('completed-astrite')).toHaveText(
      String(data.achievements.slice(0, stars).reduce((sum, item) => sum + item.astrite, 0)),
    )
    await expect(page.getByTestId('旧档案导入确认')).toHaveCount(0)
  }
  await upload('10001', 11, '2020-01-02T00:00:00+08:00')
  await upload('10002', 22, '2020-01-02T00:00:00+08:00')
  await upload('10001', 33, '2020-01-01T17:00:00Z')
  await expectOptions(page, '账号档案', 3)
  await selectValue(page, page.getByTestId('账号档案'), 'uid:10002')
  await expect(page.getByTestId('completed-astrite')).toHaveText(
    String(data.achievements.slice(0, 22).reduce((sum, item) => sum + item.astrite, 0)),
  )
  await page.reload()
  await expect(page.getByTestId('completed-astrite')).toHaveText(
    String(data.achievements.slice(0, 22).reduce((sum, item) => sum + item.astrite, 0)),
  )
  await upload(null, 44, '2020-01-02T00:00:00+08:00')
  await upload(null, 55, '2020-01-01T17:00:00Z')
  await expectOptions(page, '账号档案', 3)
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'default')
})

test('WwBox does not import the previous application current archive', async ({ page }) => {
  // Seed before loading the archive app, which holds an IndexedDB connection.
  await page.goto('/achievement/export')
  const data = await readPreviewResponse(await page.request.get(catalogMetadata.url))
  await page.evaluate(async (data) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('wuwa-achievement-archive')
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('wuwa-achievement-archive', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('exports')
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('exports', 'readwrite')
        tx.objectStore('exports').put(
          {
            ...data,
            starCount: 66,
            achievements: data.achievements.map((a: object, i: number) => ({
              ...a,
              status: i === 0 ? 'completed' : 'in_progress',
              astrite: i === 0 ? 66 : 0,
            })),
          },
          'current',
        )
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
    })
  }, data)
  await page.goto('/achievement')
  await expect(page.getByTestId('completed-astrite')).toHaveText('0')
  await expectOptions(page, '账号档案', 1)
  await expect(page.getByTestId('账号档案')).not.toHaveAttribute('data-value', '')
})

test('WwBox creates a fresh default account independently of old anonymous archives', async ({
  page,
}) => {
  await page.goto('/achievement/export')
  const catalog = await readPreviewResponse(await page.request.get(catalogMetadata.url))
  await page.evaluate(async (catalog) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('wuwa-achievement-archive', 2)
      request.onupgradeneeded = () => {
        const exports = request.result.createObjectStore('exports')
        const accounts = request.result.createObjectStore('accounts')
        const old = { ...catalog, capturedAt: '2020-01-01T00:00:00Z' }
        const newest = { ...catalog, capturedAt: '2021-01-01T00:00:00Z' }
        accounts.put(old, 'anonymous:old')
        accounts.put(newest, 'anonymous:new')
        exports.put(old, 'current')
        exports.put('anonymous:old', 'active')
      }
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
      request.onerror = () => reject(request.error)
    })
  }, catalog)
  await page.goto('/achievement')
  const account = page.getByTestId('账号档案')
  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(account).not.toContainText('2021')
  expect(
    await page.evaluate(
      async () =>
        (await indexedDB.databases()).find((db) => db.name === 'wwbox-achievements')?.version,
    ),
  ).toBe(1)
  await expectOptions(page, '账号档案', 1)
})

test('web export handles picker cancellation, write failure and a successful retry', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let attempts = 0
    Object.assign(window, {
      async showSaveFilePicker({ suggestedName }: { suggestedName: string }) {
        attempts++
        if (attempts === 1) throw new DOMException('Cancelled', 'AbortError')
        if (attempts === 2)
          return {
            async createWritable() {
              throw new DOMException('Write denied', 'NotAllowedError')
            },
          }
        const directory = await navigator.storage.getDirectory()
        return directory.getFileHandle(suggestedName, { create: true })
      },
    })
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
  await expect(page.locator('.w-message')).toHaveCount(0)
  await exportFile()
  await expect(page.locator('.w-message[data-type="error"]')).toHaveText('无法保存成就文件')

  const catalog = await readPreviewResponse(await page.request.get(catalogMetadata.url))
  const snapshot = accountFixture({
    ...catalog,
    uid: '10001',
    capturedAt: '2026-01-02T12:34:56+08:00',
  })
  await page.getByTestId('导入成就 JSON 文件').setInputFiles({
    name: 'account.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(snapshot)),
  })
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:10001')
  await exportFile()
  await expect(page.locator('.w-message[data-type="success"]')).toHaveText('成就文件已保存')
  const saved = await page.evaluate(async () => {
    const directory = await navigator.storage.getDirectory()
    const file = await directory.getFileHandle(
      'Wuthering-Waves-Achievement-10001-20260102-043456Z.json',
    )
    return (await file.getFile()).text()
  })
  expect(JSON.parse(saved)).toEqual(snapshot)
  expect(downloads).toEqual([])
})

test('edits advance the archive timestamp, older imports need approval, and deletion returns to default', async ({
  page,
}) => {
  await page.addInitScript(disableFilePickers)
  await page.goto('/achievement')
  const catalog = await readPreviewResponse(await page.request.get(catalogMetadata.url))
  const capturedAt = '2020-01-02T00:00:00.000Z'
  const snapshot = { ...catalog, uid: '10001', capturedAt }
  const account = page.getByTestId('账号档案')
  async function upload() {
    await page.getByTestId('导入成就 JSON 文件').setInputFiles({
      name: 'achievements.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(accountFixture(snapshot))),
    })
  }
  async function editFirstAchievement(initialProgress: string) {
    await page
      .getByTestId(/^查看成就详情 /)
      .first()
      .click()
    const edit = page.getByTestId('编辑成就完成状态')
    const detail = page.getByTestId('成就详情内容')
    await expect(edit).not.toBeChecked()
    await expect(detail.getByText(initialProgress, { exact: true })).toBeVisible()
    await edit.click()
    await expect(edit).toBeChecked()
    await expect(detail.getByText('1/1', { exact: true })).toBeVisible()
    await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')
    await page.getByTestId('关闭详情').click()
  }

  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('0/1406')
  await editFirstAchievement('0/1')
  await upload()
  await expect(account).toHaveAttribute('data-value', 'uid:10001')
  const archiveTime = account.locator('.archive-account-time')
  const importedTime = await archiveTime.innerText()
  await editFirstAchievement('—/—')
  await expect(archiveTime).not.toHaveText(importedTime)
  await page.reload()
  await expect(account).toHaveAttribute('data-value', 'uid:10001')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')

  const downloaded = page.waitForEvent('download')
  await revealArchiveActions(page)
  await page.getByTestId('export-achievement-file').click()
  const download = await downloaded
  await expect(page.locator('.w-message[data-type="info"]')).toHaveText('已开始下载')
  const payload = JSON.parse(await readFile((await download.path())!, 'utf8'))
  await expect(page.getByText('成就文件已保存')).toHaveCount(0)
  expect(Date.parse(payload.capturedAt)).toBeGreaterThan(Date.parse(capturedAt))
  const timestamp = /^Wuthering-Waves-Achievement-10001-(\d{8})-(\d{6})Z\.json$/.exec(
    download.suggestedFilename(),
  )
  expect(timestamp?.slice(1).join('')).toBe(
    new Date(payload.capturedAt).toISOString().slice(0, 19).replace(/\D/g, ''),
  )

  await upload()
  const overwritePrompt = page.getByTestId('旧档案导入确认')
  await expect(overwritePrompt).toBeVisible()
  await expect(overwritePrompt).toContainText('早于已保存的档案')
  await expect(page.getByTestId('取消导入旧档案')).toHaveText('保留本地档案')
  await expect(page.getByTestId('确认导入旧档案')).toHaveText('覆盖本地档案')
  await page.getByTestId('取消导入旧档案').click()
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')
  await upload()
  await page.getByTestId('确认导入旧档案').click()
  await expect(page.locator('.w-message[data-type="success"]')).toHaveText('成就档案已导入并保存')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('0/1406')
  await expect(overwritePrompt).toHaveCount(0)
  await expectOptions(page, '账号档案', 2)

  await revealArchiveActions(page)
  await page.getByTestId('删除档案').click()
  await expect(page.getByTestId('删除档案确认')).toContainText('UID 10001')
  await page.getByTestId('取消删除档案').click()
  await expect(account).toHaveAttribute('data-value', 'uid:10001')
  await revealArchiveActions(page)
  await page.getByTestId('删除档案').click()
  await page.getByTestId('确认删除档案').click()
  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')
  await expectOptions(page, '账号档案', 1)
  await revealArchiveActions(page)
  await page.getByTestId('删除档案').click()
  await expect(page.getByTestId('删除档案确认')).toContainText('清除默认账号的所有成就勾选记录')
  await page.getByTestId('取消删除档案').click()
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')
  await revealArchiveActions(page)
  await page.getByTestId('删除档案').click()
  await page.getByTestId('确认删除档案').click()
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('0/1406')
  await expect(page.getByTestId('completed-astrite')).toHaveText('0')
  await expect(page.getByTestId('completed-hidden')).toHaveText('0')
  await expect(page.locator('.category-nav-row .nav-count').first()).toHaveText(/^0\/\d+$/)
  await expect(page.locator('.sub-navigation .nav-count').first()).toHaveText(/^0\/\d+$/)
  await page.reload()
  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('0/1406')
  await editFirstAchievement('0/1')
})
