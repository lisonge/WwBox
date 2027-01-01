import { revealArchiveActions } from './select-helpers.ts'
import { catalogUrl, seedAccount, accountFixture, readPreviewResponse } from './catalog-helpers.ts'
import { selectValue, expectOptions } from './select-helpers.ts'
import { test, expect } from '@playwright/test'

test('public preview has no account progress', async ({ page }) => {
  const response = await page.request.get(catalogUrl)
  const data = await readPreviewResponse(response)
  expect(data.account).toBeNull()
  expect(data.achievements).toHaveLength(1414)
  expect(
    data.achievements
      .filter((item) => item.texts['zh-Hans']?.title === '行于未明')
      .map(({ id }) => id),
  ).toEqual([200141])
  expect(
    data.achievements.every(
      (a: { status: string; currentProgress: unknown; hasGetReward: unknown }) =>
        a.status === 'unknown' && a.currentProgress === null && a.hasGetReward === null,
    ),
  ).toBe(true)
})

test('compact account uses the same cached PNG as the public catalog', async ({ page }) => {
  const path = catalogUrl
  const catalog = await readPreviewResponse(await page.request.get(path))
  const item = catalog.achievements.find((entry) => entry.astrite > 0)!
  let downloads = 0
  await page.route('**' + path, (route) => {
    downloads++
    return route.continue()
  })
  await page.goto('/achievement')
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', String(catalog.count))
  await seedAccount(page, {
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
  })
  await expect(page.getByTestId('completed-astrite')).toHaveText(String(item.astrite))
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:10001')
  expect(downloads).toBe(1)
  await page.route('**' + path, (route) => route.abort())
  await page.reload()
  await expect(page.getByTestId('completed-astrite')).toHaveText(String(item.astrite))
})

test('UID archives replace matching accounts and anonymous archives use the default account', async ({
  page,
}) => {
  await page.goto('/achievement')
  const data = await readPreviewResponse(await page.request.get(catalogUrl))
  async function saveFixture(uid: string | null, stars: number, capturedAt: string) {
    await seedAccount(
      page,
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
    )
    await expect(page.getByTestId('completed-astrite')).toHaveText(
      String(data.achievements.slice(0, stars).reduce((sum, item) => sum + item.astrite, 0)),
    )
    await expect(page.getByTestId('share-import-dialog')).toHaveCount(0)
  }
  await saveFixture('10001', 11, '2020-01-02T00:00:00+08:00')
  await saveFixture('10002', 22, '2020-01-02T00:00:00+08:00')
  await saveFixture('10001', 33, '2020-01-01T17:00:00Z')
  await expectOptions(page, '账号档案', 3)
  await selectValue(page, page.getByTestId('账号档案'), 'uid:10002')
  await expect(page.getByTestId('completed-astrite')).toHaveText(
    String(data.achievements.slice(0, 22).reduce((sum, item) => sum + item.astrite, 0)),
  )
  await page.reload()
  await expect(page.getByTestId('completed-astrite')).toHaveText(
    String(data.achievements.slice(0, 22).reduce((sum, item) => sum + item.astrite, 0)),
  )
  await saveFixture(null, 44, '2020-01-02T00:00:00+08:00')
  await saveFixture(null, 55, '2020-01-01T17:00:00Z')
  await expectOptions(page, '账号档案', 3)
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'default')
})

test('WwBox does not import the previous application current archive', async ({ page }) => {
  // Seed before loading the archive app, which holds an IndexedDB connection.
  await page.goto('/achievement/export')
  const data = await readPreviewResponse(await page.request.get(catalogUrl))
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
  const catalog = await readPreviewResponse(await page.request.get(catalogUrl))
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
  ).toBe(2)
  await expectOptions(page, '账号档案', 1)
})

test('opening a v1 database preserves the selected UID and both progress files', async ({
  page,
}) => {
  await page.goto('/')
  const catalog = await readPreviewResponse(await page.request.get(catalogUrl))
  const data = { ...accountFixture(catalog), uid: '123456789' }
  const quest = {
    schemaVersion: 2,
    kind: 'quest-progress',
    uid: data.uid,
    finishedQuestIds: [164750000],
    manualOverrides: { '239850000': true },
  }
  await page.evaluate(
    ({ data, quest }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('wwbox-achievements', 1)
        open.onupgradeneeded = () => {
          const key = 'uid:' + data.uid
          const meta = open.result.createObjectStore('exports')
          meta.put(key, 'active')
          meta.put(quest, 'quests:' + key)
          open.result.createObjectStore('accounts').put(data, key)
        }
        open.onsuccess = () => {
          open.result.close()
          resolve()
        }
        open.onerror = () => reject(open.error)
      }),
    { data, quest },
  )
  await page.goto('/achievement')
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:123456789')
  const upgraded = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('wwbox-achievements')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['exports', 'accounts', 'extras'])
          const account = tx.objectStore('accounts').get('uid:123456789')
          const file = tx.objectStore('exports').get('quests:uid:123456789')
          tx.oncomplete = () => {
            db.close()
            resolve({ data: account.result, quest: file.result })
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
  )
  expect(upgraded).toEqual({ data, quest })
})

test('edits advance the archive timestamp and deletion returns to the saved default account', async ({
  page,
}) => {
  await page.goto('/achievement')
  const catalog = await readPreviewResponse(await page.request.get(catalogUrl))
  const capturedAt = '2020-01-02T00:00:00.000Z'
  const snapshot = { ...catalog, uid: '10001', capturedAt }
  const account = page.getByTestId('账号档案')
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
  await seedAccount(page, accountFixture(snapshot))
  await expect(account).toHaveAttribute('data-value', 'uid:10001')
  const archiveTime = account.locator('.archive-account-time')
  const importedTime = await archiveTime.innerText()
  await editFirstAchievement('—/—')
  await expect(archiveTime).not.toHaveText(importedTime)
  await page.reload()
  await expect(account).toHaveAttribute('data-value', 'uid:10001')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')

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
