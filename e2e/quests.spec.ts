import { encodeQuestShare } from '#src/features/quests/progress.ts'
import { sharePath } from '#src/lib/share.ts'
import { expect, test } from '@playwright/test'
import { expectOptions, selectValue } from './select-helpers.ts'

test('quest header, standalone UID sharing and reset', async ({ page }) => {
  await page.goto('/quest')
  const menu = page.getByTestId('档案更多操作')
  const action = async (id: string) => {
    if (await menu.isVisible()) await menu.click()
    await page.getByTestId(id).click()
  }
  const header = page.getByTestId('quests-page').locator('.topbar')
  await expect(header).toContainText('任务进度')
  await expect(header.getByTestId('quest-statistics-trigger')).toHaveCount(0)
  await expect(header.locator('input[type=file]')).toHaveCount(0)
  const { quests } = await (await page.request.get('/data/build/quest-catalog.json')).json()
  const index = quests.map((quest: { id: number }) => quest.id)
  const link = (ids: number[]) =>
    sharePath(
      '/quest',
      1,
      encodeQuestShare(
        {
          kind: 'quest-progress',
          schemaVersion: 1,
          uid: '987654321',
          ids,
        },
        index,
      ),
    )
  await page.goto(link([164750000]))
  const account = page.getByTestId('quest-account')
  await expect(account).toContainText('987654321')
  await expect(account.locator('.archive-account-time')).not.toHaveText('')
  const progress = page.getByTestId('quest-navigation').locator('.nav-count')
  await expect(progress).toHaveText('1/499')
  await page.goto(link([]))
  await page.getByTestId('cancel-quest-replace').click()
  await expect(progress).toHaveText('1/499')
  await action('share-quests')
  const dialog = page.getByTestId('quest-share-dialog')
  await expect(dialog.locator('canvas')).toBeVisible()
  const url = await dialog.locator('a').getAttribute('href')
  expect(url).toMatch(/\/quest\/s\/1\./)
  await page.keyboard.press('Escape')
  await action('clear-quest-progress')
  await expect(page.getByTestId('quest-clear-dialog')).toContainText(
    '删除 UID 987654321 的本地任务档案并返回默认账号？成就进度将保留',
  )
  await page.getByTestId('confirm-quest-clear').click()
  await expect(progress).toHaveText('0/499')
  await expect(account).toHaveAttribute('data-value', 'default')
  await page.reload()
  await expect(progress).toHaveText('0/499')
  await expectOptions(page, 'quest-account', ['默认账号'])
  await page.goto(url!)
  await expect(page).toHaveURL('/quest')
  await expect(progress).toHaveText('1/499')
  await page.goto(url!)
  await page.getByTestId('confirm-quest-replace').click()
  await expect(page.getByTestId('quest-replace-dialog')).toBeHidden()
  await page.reload()
  await expect(progress).toHaveText('1/499')
  await selectValue(page, account, 'default')
  await expect(progress).toHaveText('0/499')
  await page.locator('[data-quest-id] input').first().check()
  await expect(progress).toHaveText('1/499')
  await action('clear-quest-progress')
  await expect(page.getByTestId('quest-clear-dialog')).toContainText('清空默认账号')
  await page.getByTestId('confirm-quest-clear').click()
  await expect(progress).toHaveText('0/499')
  await expect(account.locator('.archive-account-time')).toHaveCount(0)
  await selectValue(page, account, 'uid:987654321')
  await expect(progress).toHaveText('1/499')
})

test('quest search ignores partial and complete quest IDs', async ({ page }) => {
  await page.goto('/quest')
  const search = page.getByPlaceholder('搜索任务')
  const list = page.getByTestId('quest-list')
  for (const query of ['1', '297750000']) {
    await search.fill(query)
    await expect(list).toHaveAttribute('data-count', '0')
  }
  await search.fill('天堂之日')
  await expect(list).toHaveAttribute('data-count', '1')
  await expect(list.locator('[data-quest-id="297750000"]')).toBeVisible()
})

test('quest search highlights visible names, series and courier fields and clears old ranges', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/quest')
  const search = page.getByPlaceholder('搜索任务')
  const matches = () =>
    page.evaluate(() =>
      Array.from(CSS.highlights.get('search-match') ?? [], (range) =>
        range.startContainer.textContent?.slice(range.startOffset, range.endOffset),
      ),
    )
  await search.fill('  天堂  ')
  await expect.poll(matches).toEqual(['天堂', '天堂'])
  const color = () =>
    page
      .getByTestId('quest-conditions-297750000')
      .evaluate((element) => getComputedStyle(element, '::highlight(search-match)').color)
  await expect.poll(color).toBe('rgb(30, 142, 252)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(color).toBe('rgb(112, 186, 255)')
  await search.fill('快递员')
  await expect.poll(matches).toEqual(['快递员'])
  await search.fill('阿澄 · 中曲台地（击败敌人）')
  await expect.poll(matches).toEqual(['阿澄', '中曲台地', '击败敌人'])
  await search.clear()
  await expect.poll(matches).toEqual([])
})

test('newly completed quests stay visible until the unfinished filter is reapplied', async ({
  page,
}) => {
  await page.goto('/quest')
  const list = page.getByTestId('quest-list')
  const search = page.getByPlaceholder('搜索任务')
  const first = list.locator('[data-quest-id="297750000"] input')
  const second = list.locator('[data-quest-id="297750001"] input')
  const progress = page.getByTestId('quest-navigation').locator('.nav-count')
  await search.fill('照龙映珠')
  const related = list.locator('[data-chain="related"]')
  await expect(related).toContainText('关联任务')
  await expect(related.getByTestId('quest-conditions-146900005')).toBeVisible()
  await search.fill('天堂日后')
  await expect(list.locator('[data-chain]')).toHaveCount(0)
  await expect(list.getByTestId('quest-conditions-297750001')).toBeVisible()
  await search.fill('天堂')
  const stages = list.locator('[data-chain="stages"]')
  await expect(list.locator('[data-quest-kind="2"]')).toHaveText('纪闻任务')
  await expect(list.locator('[data-quest-id="297750000"]')).toContainText('天堂之日4.0')
  await expect(list.locator('[data-quest-id="297750001"]')).toContainText('天堂日后4.0')
  await expect(stages).toContainText('阶段任务')
  await expect(stages.locator('[data-quest-id]')).toHaveCount(2)
  await first.click()
  await expect(progress).toHaveText('1/499')
  await expect(first).toBeChecked()
  await second.click()
  await expect(progress).toHaveText('2/499')
  await expect(first).toBeChecked()
  await expect(second).toBeChecked()
  await expect(page.locator('[data-field="region"]')).toHaveCount(0)
  await expect(first).toBeChecked()
  await second.click()
  await expect(progress).toHaveText('1/499')
  await expect(second).not.toBeChecked()
  await first.click()
  await expect(progress).toHaveText('0/499')
  await first.click()
  await expect(progress).toHaveText('1/499')
  await search.fill('天堂 ')
  await expect(first).toHaveCount(0)
  await expect(second).toBeVisible()
  await expect(stages).toHaveCount(0)
  await expect(list.getByTestId('quest-conditions-297750001')).toHaveCount(0)
  await expect(progress).toHaveText('1/499')
  await search.clear()
  await expect(list).toHaveAttribute('data-count', '498')
  await search.fill('天堂之日')
  await expect(list).toHaveAttribute('data-count', '0')
  await page.getByTestId('quest-status').uncheck()
  await expect(first).toBeChecked()
  await first.uncheck()
  await expect(progress).toHaveText('0/499')
})

test('quest checkboxes and toolbar stay interactive while changes are saving', async ({ page }) => {
  await page.goto('/quest')
  await page.getByPlaceholder('搜索任务').fill('天堂')
  const first = page.locator('[data-quest-id="297750000"] input')
  const second = page.locator('[data-quest-id="297750001"] input')
  const progress = page.getByTestId('quest-navigation').locator('.nav-count')
  await expect(first).toBeVisible()

  // Hold the first database open so every click below precedes the first write.
  await page.evaluate(() => {
    const open = indexedDB.open
    indexedDB.open = function (...args) {
      indexedDB.open = open
      const request = open.apply(this, args)
      request.addEventListener('success', (event) => {
        event.stopImmediatePropagation()
        window.addEventListener(
          'release-quest-save',
          () => request.onsuccess?.call(request, event),
          {
            once: true,
          },
        )
        document.documentElement.dataset.questSaveHeld = 'true'
      })
      return request
    }
  })
  await first.click()
  await expect(page.locator('html')).toHaveAttribute('data-quest-save-held', 'true')
  await expect(first).toBeEnabled()
  await expect(first).toBeChecked()
  await expect(second).toBeEnabled()
  await expect(page.getByTestId('quest-account')).toBeEnabled()
  await expect(progress).toHaveText('1/499')
  await second.click()
  await expect(progress).toHaveText('2/499')
  await second.uncheck()
  await expect(second).not.toBeChecked()
  await expect(first).toBeChecked()
  await page.evaluate(() => window.dispatchEvent(new Event('release-quest-save')))
  await page.getByTestId('app-nav-home').click()
  await page.getByTestId('app-nav-quests').click()
  await expect(progress).toHaveText('1/499')
  await page.getByTestId('quest-status').uncheck()
  await expect(first).toBeChecked()
  await expect(second).not.toBeChecked()
})

test('a failed quest write restores the checkbox and count', async ({ page }) => {
  await page.goto('/quest')
  await page.getByPlaceholder('搜索任务').fill('天堂之日')
  const checkbox = page.locator('[data-quest-id="297750000"] input')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key !== 'quests:default') return put.call(this, value, key)
      IDBObjectStore.prototype.put = put
      throw new Error('Test write failure')
    }
  })
  await checkbox.click()
  await expect(page.locator('.w-message[data-type="error"]')).toContainText('保存失败')
  await expect(checkbox).not.toBeChecked()
  await expect(page.getByTestId('quest-navigation').locator('.nav-count')).toHaveText('0/499')
  await checkbox.click()
  await expect(checkbox).toBeChecked()
})

test('empty quest results let users clear all filters without changing progress', async ({
  page,
}) => {
  await page.goto('/quest')
  const list = page.getByTestId('quest-list')
  const search = page.getByPlaceholder('搜索任务')
  const menu = page.getByTestId('打开导航')
  const nav = page.getByTestId('quest-navigation')
  await expect(list).toHaveAttribute('data-count', '499')
  if (await menu.isVisible()) await menu.click()
  await nav.locator('[data-option="2"]').click()
  await page.getByTestId('版本筛选').click()
  await page.locator('[data-version="4.0"]').check()
  await page.keyboard.press('Escape')
  await page.getByTestId('quests-stars').check()
  await search.fill('天堂之日')
  await list.locator('[data-quest-id="297750000"] input').click()
  await expect(nav.locator('.nav-count')).toHaveText('1/499')
  await search.fill('no-such-quest')
  await expect(list).toHaveAttribute('data-count', '0')
  await expect(list).toContainText('没有找到匹配的任务')
  await expect(list).toContainText('试试其他关键词，或放宽筛选条件')
  await page.reload()
  await expect(search).toHaveValue('no-such-quest')
  await expect(nav.locator('[data-option="2"]')).toHaveAttribute('data-selected', 'true')
  await expect(page.getByTestId('版本筛选')).toHaveText('4.0')
  await expect(page.getByTestId('quests-stars')).toBeChecked()
  await expect(page.getByTestId('quest-status')).toBeChecked()
  await list.getByText('清除搜索与筛选', { exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(page.getByTestId('版本筛选')).toHaveText('全部版本')
  await expect(page.getByTestId('quest-status')).not.toBeChecked()
  await expect(page.getByTestId('quests-stars')).not.toBeChecked()
  await expect(nav.locator('[data-option][data-selected=true]')).toHaveCount(0)
  await expect(list).toHaveAttribute('data-count', '499')
  await expect(nav.locator('.nav-count')).toHaveText('1/499')
  await expect(page.getByText('清除搜索与筛选', { exact: true })).toHaveCount(0)
})

test('couriers collapse as a series and retain independent progress and guide terms', async ({
  page,
}) => {
  await page.goto('/quest')
  const list = page.getByTestId('quest-list')
  const search = page.getByPlaceholder('搜索任务')
  await search.fill('快递员')
  await expect(list).toHaveAttribute('data-count', '13')
  const series = list.locator('[data-quest-series="couriers"]')
  await expect(series).toHaveText('快递员')
  const encounters = list.locator('[data-quest-id]')
  await expect(encounters.nth(1)).toHaveAttribute('data-quest-id', '310000019')
  await expect(encounters.nth(4)).toHaveAttribute('data-quest-id', '310000017')
  const row = list.locator('[data-quest-id="310000020"]')
  await expect(row).toContainText('阿澄 · 中曲台地（击败敌人）')
  await expect(row).not.toContainText('快递员')
  await expect(list.locator('[data-quest-id="310000017"]')).toContainText('兴白 · 中曲台地1.0')
  const url = new URL((await row.locator('a').getAttribute('href'))!)
  expect(url.searchParams.get('keyword')).toBe('鸣潮 快递员 阿澄 中曲台地 击败敌人')
  await series.click()
  await expect(row).toHaveCount(0)
  await series.click()
  await row.locator('input').click()
  await expect(row.locator('input')).toBeChecked()
  await expect(list.locator('[data-quest-id="310000018"] input')).not.toBeChecked()
  await page.getByTestId('quest-status').uncheck()
  await search.fill('阿澄 · 中曲台地（击败敌人）')
  await expect(list).toHaveAttribute('data-count', '1')
  await expect(series).toHaveCount(0)
  await expect(row).toContainText('快递员 · 阿澄 · 中曲台地（击败敌人）')
  await expect(row.locator('input')).toBeChecked()
})

test('quest checkmarks, filters, rewards and active account survive navigation', async ({
  page,
  isMobile,
}) => {
  await page.goto('/')
  await page.getByTestId('app-nav-quests').click()
  await expect(page).toHaveURL('/quest')
  await expect(page.locator('.topbar')).toContainText('任务进度')
  const unfinished = page.getByLabel('只看未完成', { exact: true })
  const stars = page.getByLabel('只看有星声', { exact: true })
  const nav = page.getByTestId('quest-navigation')
  const overview = nav.locator('.nav-overview')
  const progress = overview.locator('.nav-count')
  const rewards = overview.getByTestId('completed-astrite')
  const hidden = nav.locator('[data-field="kind"] [data-option="11"]')
  await expect(page.locator('.topbar')).not.toContainText(/\/\s*499/)
  await expect(unfinished).toBeChecked()
  await expect(stars).not.toBeChecked()
  await expect(overview).toContainText('任务进度')
  await expect(overview.locator('.archive-summary-item')).toHaveText(['已获星声0/16150'])
  await expect(hidden).toHaveText('隐藏任务0/19')
  const account = page.getByTestId('quest-account')
  const task = (id: number) => page.locator('[data-quest-id="' + id + '"]')
  const search = page.getByPlaceholder('搜索任务')
  await expect(progress).toHaveText('0/499')
  const list = page.getByTestId('quest-list')
  await expect(list).toHaveAttribute('data-count', '499')
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(list.locator('[data-index="0"]')).toHaveCount(0)
  await expect(page.getByTestId('capture-open')).toHaveCount(0)
  await search.fill('天堂')
  await expect(task(297750000).getByTestId('quest-conditions-297750000')).toBeVisible()
  await expect(task(297750001).getByTestId('quest-conditions-297750001')).toHaveCount(0)
  await expect(task(297750000).locator('a')).toHaveAttribute('href', /search.bilibili.com/)
  await stars.click()
  await expect(task(297750001)).toHaveCount(0)
  await expect(list.locator('[data-chain]')).toHaveCount(0)
  await page.getByTestId('quest-reward-297750000').click()
  await expect(page.locator('[popover]:popover-open')).toContainText('星声 ×30')
  const square = page.locator('[popover]:popover-open [data-item-id="80893035"]')
  await expect(square).toHaveText('深黄方块 ×1')
  await expect
    .poll(() => square.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  await stars.click()
  await task(297750000).locator('input').click()
  await expect(progress).toHaveText('1/499')
  await expect(rewards).toHaveText('30')
  await expect(page.getByTestId('quest-conditions-297750000')).toHaveCount(0)
  await task(297750000).locator('input').uncheck()
  await expect(rewards).toHaveText('0')
  await expect(progress).toHaveText('0/499')
  await task(297750000).locator('input').click()
  await expect(progress).toHaveText('1/499')
  await page.evaluate(async () => {
    const request = indexedDB.open('wwbox-achievements')
    await new Promise<void>((resolve, reject) => {
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction(['accounts', 'exports'], 'readwrite')
        tx.objectStore('exports').put(
          {
            schemaVersion: 1,
            kind: 'quest-progress',
            uid: '123456789',
            ids: [164750000, 181750007],
          },
          'quests:uid:123456789',
        )
        tx.objectStore('accounts').put(
          {
            schemaVersion: 3,
            kind: 'account-progress',
            complete: true,
            uid: '123456789',
            capturedAt: '2026-11-01T10:00:00Z',
            resourceFingerprint: 'fixture',
            count: 2,
            completedCount: 2,
            starCount: 2,
            groupStates: [],
            achievements: [200729, 200749].map((id) => ({
              id,
              previousId: -1,
              nextId: -1,
              currentProgress: 1,
              maxProgress: 1,
              hasGetReward: id === 200749,
              finishTimeRaw: id === 200729 ? 100 : null,
            })),
          },
          'uid:123456789',
        )
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
    })
  })
  await page.reload()
  await expect(progress).toHaveText('1/499')
  await expect(search).toHaveValue('天堂')
  await search.clear()
  await expect(list).toHaveAttribute('data-count', '498')
  await unfinished.uncheck()
  await expect(list).toHaveAttribute('data-count', '499')
  await stars.check()
  await expect(list).toHaveAttribute('data-count', '321')
  await search.fill('天堂之日')
  await expect(task(297750000).locator('input')).toBeChecked()
  await search.clear()
  await selectValue(page, account, 'uid:123456789')
  await expect(progress).toHaveText('1/499')
  await expect(account.locator('.archive-account-time')).toHaveCount(0)
  const more = page.getByTestId('档案更多操作')
  if (await more.isVisible()) await more.click()
  await page.getByTestId('clear-quest-progress').click()
  await page.getByTestId('confirm-quest-clear').click()
  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(progress).toHaveText('1/499')
  await expect(rewards).toHaveText('30')
  await page.reload()
  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(rewards).toHaveText('30')
  await selectValue(page, account, 'uid:123456789')
  await expect(progress).toHaveText('0/499')
  await expect(account).toContainText('123456789')
  await expect(account.locator('.archive-account-time')).toHaveCount(0)
  await search.fill('悠然一日')
  await expect(page.getByTestId('quest-achievements-164750000')).toHaveAttribute(
    'data-done',
    'true',
  )
  if (!isMobile) {
    await page.getByTestId('quests-stars').hover()
    const tooltip = page.locator('.w-tooltip:popover-open')
    await expect(tooltip).toContainText('任务奖励共 0 星声')
    await expect(tooltip).toContainText('关联成就星声已获 5 / 5')
    await page.keyboard.press('Escape')
  }
  await search.clear()
  await stars.uncheck()
  await search.fill('来自雪白深处')
  const trophy = page.getByTestId('quest-achievements-162750012')
  await expect(trophy).toHaveText('5')
  await expect(trophy).toHaveAttribute('data-done', 'true')
  await trophy.click()
  const details = page.getByTestId('quest-achievement-details')
  await expect(details).toContainText('二选一')
  await expect(details.locator('[data-achievement-id="200728"]')).toContainText('已选另一项')
  await expect(details.locator('[data-achievement-id="200729"]')).toContainText('已完成')
  await page.keyboard.press('Escape')
  await search.clear()
  await unfinished.check()
  const menu = page.getByTestId('打开导航')
  const selectKind = async (id: string) => {
    if (await menu.isVisible()) await menu.click()
    await nav.locator(`[data-field="kind"] [data-option="${id}"]`).click()
    await expect(page.getByTestId('收起导航')).toHaveCount(0)
  }
  await expect(page.locator('[data-field="region"], [data-region]')).toHaveCount(0)
  const kinds = nav.locator('[data-field="kind"] [data-option]')
  await expect(kinds).toHaveCount(9)
  const globalCounts = await kinds.allTextContents()
  const selected = nav.locator('[data-option][data-selected=true]')
  await expect(list).toHaveAttribute('data-count', '499')
  await expect(list.locator('[data-quest-kind]').first()).toHaveAttribute('data-quest-kind', '1')
  await selectKind('2')
  await expect(selected).toHaveAttribute('data-option', '2')
  await expect(list).toHaveAttribute('data-count', '270')
  await expect(page.locator('[data-field="region"], [data-region], [data-quest-kind]')).toHaveCount(
    0,
  )
  await expect(list.locator('[data-quest-id]').first()).toContainText('失踪的孤鸿1.0')
  await search.fill('新联邦')
  await expect(list).toHaveAttribute('data-count', '0')
  await expect(kinds).toHaveText(globalCounts)
  await search.clear()
  await selectKind('2')
  await expect(selected).toHaveCount(0)
  await expect(list).toHaveAttribute('data-count', '499')
  await expect(list.locator('[data-quest-kind]').first()).toBeVisible()
  await selectKind('11')
  await expect(list.locator('[data-region],[data-quest-kind]')).toHaveCount(0)
  await expect(list).toHaveAttribute('data-count', '19')
  await expect(selected).toHaveAttribute('data-option', '11')
  await page.getByTestId('版本筛选').click()
  await page.locator('[data-version="3.1"]').click()
  await page.keyboard.press('Escape')
  await expect(task(115750001)).toBeVisible()
  await expect(task(115750001)).toContainText('3.1')
  await task(115750001).locator('input').click()
  await expect(progress).toHaveText('1/499')
  await expect(hidden).toHaveText('隐藏任务1/19')
  await expect(rewards).toHaveText('20')
  await page.getByTestId('app-nav-home').click()
  await page.getByTestId('app-nav-quests').click()
  await expect(account).toContainText('123456789')
  await selectKind('11')
  await page.getByTestId('版本筛选').click()
  await page.getByTestId('版本筛选弹层').getByText('全部版本', { exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(list).toHaveAttribute('data-count', '498')
  await selectValue(page, account, 'default')
  await unfinished.uncheck()
  await expect(hidden).toHaveText('隐藏任务0/19')
  await expect(rewards).toHaveText('30')
  await search.fill('天堂之日')
  await expect(task(297750000).locator('input')).toBeChecked()
  await search.fill('重启智造立方·冰原地表')
  await expect(task(115750001).locator('input')).not.toBeChecked()
  await search.fill('来自雪白深处')
  await expect(trophy).toHaveAttribute('data-done', 'false')
})

test('story order spans regions with no section headers or synthetic dependencies', async ({
  page,
}) => {
  await page.goto('/quest')
  const list = page.getByTestId('quest-list')
  const tabs = page.locator('[data-field="region"]')
  const menu = page.getByTestId('打开导航')
  const story = page.locator('[data-field="kind"] [data-option="1"]')
  await expect(list).toHaveAttribute('data-count', '499')
  if (await menu.isVisible()) await menu.click()
  await story.click()
  await expect(tabs).toHaveCount(0)
  await expect(list).toHaveAttribute('data-count', '56')
  await expect(list.locator('[data-region], [data-quest-kind], [data-chain]')).toHaveCount(0)
  await expect(list.locator('[data-quest-id]').first()).toContainText('万象新声·上')
  await expect(list.locator('[data-quest-id="139000026"]')).toHaveAttribute(
    'data-connected',
    '139000025',
  )
  await expect(list.locator('[data-quest-id="880000013"]')).toHaveAttribute(
    'data-connected',
    '140000004',
  )
  await page.getByPlaceholder('搜索任务').fill('万象新声')
  await expect(list).toHaveAttribute('data-count', '2')
  if (await menu.isVisible()) await menu.click()
  await story.click()
  await expect(tabs).toHaveCount(0)
  await expect(list.locator('[data-quest-kind="1"]')).toBeVisible()
})

test('quest group headings reuse the sidebar icons and localized names', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('wwbox-language', 'de'))
  await page.goto('/quest')
  const search = page.getByPlaceholder('Quests suchen')
  const sidebar = page.getByTestId('quest-navigation')
  const list = page.getByTestId('quest-list')
  for (const [id, title, kind, label] of [
    [118000002, 'Klagelied von Jenseits', 9, 'Erkundungsquests'],
    [106000003, 'Schatzkarte', 11, 'Verborgene Quests'],
  ] as const) {
    await search.click()
    await search.fill(title)
    const row = list.locator(`[data-quest-id="${id}"]`)
    const icon = list.locator(`[data-quest-kind="${kind}"]`)
    const option = sidebar.locator(`[data-option="${kind}"]`)
    await expect(icon).toBeVisible()
    await expect(option).toContainText(label)
    await expect(row).not.toContainText(label)
    if (kind === 11) {
      await expect(icon.locator('[data-icon="achievement-hidden"]')).toBeVisible()
      await expect(option.locator('[data-icon="achievement-hidden"]')).toHaveCount(1)
    } else {
      await expect(icon.locator('img')).toHaveAttribute(
        'src',
        (await option.locator('img').getAttribute('src'))!,
      )
    }
    await expect(icon).toContainText(label)
    await icon.click()
    await expect(row).toHaveCount(0)
    await icon.click()
    await expect(row).toBeVisible()
  }
})

test('quest rewards show featured quantities or a single gift icon with full details', async ({
  page,
  isMobile,
}) => {
  await page.goto('/quest')
  const search = page.getByPlaceholder('搜索任务')
  await search.fill('怪客悬赏令')
  const tide = page.getByTestId('quest-reward-303000000')
  await expect(tide).toHaveText('1')
  await expect(tide.locator('img')).toHaveCount(1)
  if (isMobile) await tide.tap()
  else await tide.hover()
  const details = page.locator('[popover]:popover-open')
  await expect(details).toContainText('唤声涡纹 ×1')
  await page.keyboard.press('Escape')
  await search.fill('长路鳞迹')
  const ordinary = page.getByTestId('quest-reward-11900018')
  await expect(ordinary.locator('svg')).toHaveAttribute('data-icon', 'gift')
  await expect(ordinary.locator('img')).toHaveCount(0)
  await expect(ordinary).toHaveText('')
  await ordinary.click()
  await expect(details.locator('[data-item-id]')).toHaveCount(5)
  await expect(details).toContainText('贝币 ×30000')
  await page.keyboard.press('Escape')
  await search.fill('天堂之日')
  const astrite = page.getByTestId('quest-reward-297750000')
  await expect(astrite).toHaveText('30')
  await expect(astrite.locator('img')).toHaveCount(1)
})

test('quest conditions open on hover or tap and follow completion changes', async ({
  page,
  isMobile,
}) => {
  await page.goto('/quest')
  const search = page.getByPlaceholder('搜索任务')
  const details = page.getByTestId('quest-condition-details')
  const trigger = (id: number) => page.getByTestId('quest-conditions-' + id)
  const open = async (id: number) => {
    if (isMobile) await trigger(id).tap()
    else {
      await page.mouse.move(0, 0)
      await trigger(id).hover()
    }
    await expect(details).toBeVisible()
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await expect(details).toBeHidden()
  }
  await search.fill('天堂')
  await expect(page.getByTestId('quest-list')).not.toContainText('方块对决')
  await expect(trigger(297750000)).toHaveText('天堂之日')
  await expect(page.getByTestId('quest-list').locator('[data-icon="link"]')).toHaveCount(0)
  await open(297750000)
  await expect(details).toContainText('常驻活动')
  await expect(details).toContainText('方块对决·命运博弈')
  await close()
  const toggleExploration = async () => {
    if (isMobile) await page.getByTestId('打开导航').click()
    await page.getByTestId('quest-navigation').locator('[data-option="9"]').click()
  }
  await toggleExploration()
  await search.clear()
  await expect(trigger(146900005)).toHaveCount(0)
  await expect(page.locator('[data-quest-id="146900005"]')).toHaveAttribute(
    'data-connected',
    /146900001/,
  )
  await expect(page.locator('[data-quest-id="146900001"]')).toHaveAttribute('data-branch', 'true')
  await search.fill('照龙映珠')
  await open(146900005)
  await expect(details).toContainText('黄白交界之处')
  await expect(details).toContainText('拱形山石之巅')
  await close()
  await search.clear()
  const parent = page.locator('[data-quest-id="146000000"] input')
  const branch = page.locator('[data-quest-id="146900001"] input')
  await parent.click()
  await expect(parent).toBeChecked()
  await expect(trigger(146900001)).toHaveCount(0)
  await branch.click()
  await expect(branch).toBeChecked()
  await search.fill('最后的仪式')
  await open(146900005)
  await expect(details).not.toContainText('黄白交界之处')
  await close()
  await toggleExploration()
  await search.fill('驶向何处的列车')
  await open(146700001)
  await expect(details).toContainText('关联任务')
  await expect(details).toContainText('不思议怪谈·匿名的邀约者')
  await expect(details).not.toContainText('未完成的前置任务')
  await close()
  await search.fill('捕影捉风')
  await expect(page.getByTestId('quest-list')).not.toContainText('任选一条路线')
  await open(189700001)
  await expect(details).toContainText('任选一条路线')
  await close()
  await search.fill('怪客悬赏令')
  const bounty = page.getByTestId('quest-list').locator('[data-chain="related"]')
  await expect(bounty.getByText('关联任务', { exact: true })).toBeVisible()
  await expect(bounty.locator('[data-quest-id]')).toHaveCount(6)
  await expect(bounty.locator('[data-quest-id]').last()).toContainText('怪客悬赏令')
  await expect(trigger(303000000)).toHaveCount(0)
  await page.getByTestId('quests-stars').check()
  await expect(page.getByTestId('quest-list')).not.toContainText('还需完成')
  await open(303000000)
  await expect(details).toContainText('还需完成 5 项委托')
  await expect(details).toContainText('讨伐无法者达斯克')
})

test('achievement popover shows conditions and shared quests on hover or tap', async ({
  page,
  isMobile,
}) => {
  await page.goto('/quest')
  const search = page.getByPlaceholder('搜索任务')
  await search.fill('统驭冠塔')
  const button = page.getByTestId('quest-achievements-142000005')
  await expect(button.locator('[data-icon="link"]')).toHaveCount(0)
  if (isMobile) await button.tap()
  else await button.hover()
  const details = page.getByTestId('quest-achievement-details')
  await expect(details).toContainText('需满足全部条件')
  await expect(details).toContainText('多项任务共享，仅计一次')
  for (const name of ['统驭冠塔', '暮光冠塔', '回声冠塔']) await expect(details).toContainText(name)
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()
  await search.fill('悠然一日')
  await page.getByTestId('quests-stars').click()
  await page.getByTestId('quest-achievements-164750000').click()
  await expect(details).toContainText('一日悠然')
  await expect(details).toContainText('未完成')
})

test('quest dialog reads local quests without launching the game and preserves manual completions', async ({
  page,
}) => {
  await page.goto('/quest?showcase=1')
  const button = page.getByTestId('capture-open')
  const count = page.getByTestId('quest-navigation').locator('.nav-count')
  await button.click()
  const dialog = page.getByTestId('quest-capture-dialog')
  const start = page.getByTestId('quest-capture-start')
  await expect(dialog.locator('#game-path')).toHaveValue(/Wuthering Waves\.exe$/)
  await expect(dialog.getByTestId('resource-quality')).toHaveCount(0)
  await expect(count).toHaveText('0/499')
  await start.click()
  await expect(page.getByText('已更新 UID 123456789 的任务进度')).toBeVisible()
  await expect(page.getByTestId('quest-account')).toContainText('123456789')
  await expect(count).toHaveText('2/499')
  await expect(page.getByTestId('capture-dialog')).toHaveCount(0)
  await expect(page.getByTestId('quest-capture-dialog')).toHaveCount(0)
  await expect(page.getByTestId('sdk-prepare')).toHaveCount(0)
  await page.locator('[data-quest-id] input').first().check()
  await expect(count).toHaveText('3/499')
  await button.click()
  await start.click()
  await expect(dialog).toBeHidden()
  await expect(button).toHaveAttribute('data-running', 'false')
  await expect(count).toHaveText('3/499')
  await page.getByTestId('app-nav-achievements').click()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'default')
})

test('missing local records leave the quest archive intact and allow retry', async ({ page }) => {
  await page.goto('/quest?mock=1')
  await page.locator('[data-quest-id] input').first().check()
  await page.getByTestId('capture-open').click()
  const dialog = page.getByTestId('quest-capture-dialog')
  const start = page.getByTestId('quest-capture-start')
  await start.click()
  await expect(page.getByText(/未找到完整任务记录/)).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(start).toBeEnabled()
  await expect(dialog.locator('#game-path')).toHaveValue(/Wuthering Waves\.exe$/)
  await expect(page.getByTestId('quest-navigation').locator('.nav-count')).toHaveText('1/499')
  await expect(page.getByTestId('capture-open')).toBeEnabled()
})

test('one capture from achievements refreshes both archives and selects the game UID', async ({
  page,
}) => {
  await page.goto('/achievement?showcase=1')
  await page.getByTestId('capture-open').click()
  await page.getByTestId('sdk-prepare').click()
  await expect(page.getByTestId('sdk-state')).toHaveText('准备完毕')
  await page.getByTestId('开始采集').click()
  await expect(page.getByTestId('capture-open')).toHaveAttribute('data-running', 'true')
  await expect(page.locator('#game-path')).toBeDisabled()
  await expect(page.getByTestId('capture-dialog')).toBeHidden({ timeout: 15000 })
  await page.getByTestId('app-nav-quests').click()
  await expect(page.getByTestId('quest-account')).toContainText('123456789')
  await expect(page.getByTestId('quest-navigation').locator('.nav-count')).toHaveText('2/499')
  await page.getByTestId('app-nav-achievements').click()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:123456789')
  await page.getByTestId('capture-open').click()
  await expect(page.getByTestId('capture-dialog')).toBeVisible()
  await page.getByTestId('close-capture').click()
  await page.getByTestId('app-nav-quests').click()
  const account = page.getByTestId('quest-account')
  await expect(account).toContainText('123456789')
  const more = page.getByTestId('档案更多操作')
  if (await more.isVisible()) await more.click()
  await page.getByTestId('clear-quest-progress').click()
  await page.getByTestId('confirm-quest-clear').click()
  await expect(account).toHaveAttribute('data-value', 'default')
  await selectValue(page, account, 'uid:123456789')
  await expect(page.getByTestId('quest-navigation').locator('.nav-count')).toHaveText('0/499')
  await expect(account.locator('.archive-account-time')).toHaveCount(0)
})
