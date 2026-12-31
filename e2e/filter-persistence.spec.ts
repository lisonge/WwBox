import {
  catalogUrl,
  receiveAccount,
  accountFixture,
  readPreviewResponse,
} from './catalog-helpers.ts'
import { expect, test, type Page } from '@playwright/test'
import { selectValue } from './select-helpers.ts'

for (const [name, id, title, count] of [
  ['single', 100101, '抛瓦！', 1],
  ['exclusive', 200710, '独自凝望的星海', 2],
] as const) {
  test(`${name} completions stay visible until filters change, not when equal values are reapplied`, async ({
    page,
  }) => {
    await page.goto('/achievement')
    const search = page.getByTestId('搜索成就')
    const list = page.getByTestId('成就列表')
    const row = page.getByTestId(`成就卡片 ${id}`)
    const hideCompleted = page.getByTestId('隐藏已完成')
    const expectRetained = async () => {
      await expect(row).toHaveAttribute('data-completed', 'true')
      await expect(list).toHaveAttribute('data-count', count.toString())
    }
    const reapplySameVersions = async () => {
      await page.getByTestId('版本筛选').click()
      await page.getByTestId('版本筛选弹层').getByText('全部版本', { exact: true }).click()
      await search.click()
    }

    await search.fill(title)
    await hideCompleted.check()
    await row.press('Enter')
    await expectRetained()
    if (name === 'exclusive')
      await expect(page.getByTestId('成就卡片 200711')).toHaveAttribute(
        'data-exclusive-alternative',
        'true',
      )
    await reapplySameVersions()
    await expectRetained()
    await row.press('Enter')
    await expect(row).toHaveAttribute('data-completed', 'false')
    await expect(list).toHaveAttribute('data-count', count.toString())
    await row.press('Enter')
    await expectRetained()

    await search.fill(`${title} `)
    await expect(list).toHaveAttribute('data-count', '0')
    await hideCompleted.uncheck()
    await expectRetained()
    await row.press('Enter')
    await expect(row).toHaveAttribute('data-completed', 'false')
    await hideCompleted.check()
    await row.press('Enter')
    await expectRetained()
    await reapplySameVersions()
    await expectRetained()
    await page.reload()
    await expect(hideCompleted).toBeChecked()
    await expect(list).toHaveAttribute('data-count', '0')
  })
}

async function expectFilters(page: Page, query: string, version: string, checked: boolean) {
  await expect(page.getByTestId('搜索成就')).toHaveValue(query)
  await expect(page.getByTestId('版本筛选')).toHaveText(version)
  await expect(page.getByTestId('只看隐藏成就')).toBeChecked({ checked })
  await expect(page.getByTestId('隐藏已完成')).toBeChecked({ checked })
}

async function setFilters(page: Page) {
  await page.getByTestId('搜索成就').fill('行于未明')
  await page.getByTestId('版本筛选').click()
  await page.getByTestId('版本筛选弹层').locator('[data-version="3.7"]').check()
  await page.getByTestId('搜索成就').click()
  await page.getByTestId('只看隐藏成就').check()
  await page.getByTestId('隐藏已完成').check()
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '1')
}

test('all filters persist when opening a new browser tab or reopening the page', async ({
  page,
  context,
}) => {
  await page.goto('/achievement')
  await setFilters(page)
  await page.reload()
  await expectFilters(page, '行于未明', '3.7', true)
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '1')

  const other = await context.newPage()
  await other.goto('/achievement')
  await expectFilters(other, '行于未明', '3.7', true)
  await other.getByTestId('搜索成就').fill('another tab')
  await expectFilters(page, '行于未明', '3.7', true)
  await page.reload()
  await expectFilters(page, 'another tab', '3.7', true)
  await other.close()

  await page.close()
  const reopened = await context.newPage()
  await reopened.goto('/achievement')
  await expectFilters(reopened, 'another tab', '3.7', true)
})

test('import and account switching retain filters and refresh the completed snapshot', async ({
  page,
}) => {
  await page.goto('/achievement')
  await setFilters(page)
  const catalog = await readPreviewResponse(await page.request.get(catalogUrl))
  await receiveAccount(
    page,
    accountFixture({
      ...catalog,
      uid: '10001',
      capturedAt: '2020-01-02T00:00:00Z',
      achievements: catalog.achievements.map((item) =>
        item.id === 200141 ? { ...item, status: 'completed' } : item,
      ),
    }),
  )
  const account = page.getByTestId('账号档案')
  await expect(account).toHaveAttribute('data-value', 'uid:10001')
  await expectFilters(page, '行于未明', '3.7', true)
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '0')

  await selectValue(page, account, 'default')
  await expectFilters(page, '行于未明', '3.7', true)
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '1')
  await selectValue(page, account, 'uid:10001')
  await expectFilters(page, '行于未明', '3.7', true)
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '0')
  await page.reload()
  await expectFilters(page, '行于未明', '3.7', true)
  await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '0')

  await page.getByText('清除搜索与筛选', { exact: true }).click()
  await expectFilters(page, '', '全部版本', false)
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('wwbox-view-achievements')!).state.view.filters,
    ),
  ).toEqual({
    query: '',
    versions: [],
    category: null,
    group: null,
    hideCompleted: false,
    visibility: 'all',
  })
  await page.reload()
  await expectFilters(page, '', '全部版本', false)
  const list = page.getByTestId('成就列表')
  await list.evaluate((el) => {
    el.scrollTop = 2400
  })
  await expect(list.locator('[data-index="0"]')).toHaveCount(0)
  await selectValue(page, account, 'default')
  await expect(account).toHaveAttribute('data-value', 'default')
  await expect(list).toHaveJSProperty('scrollTop', 0)
})

test('three tool tabs restore independent filters, group collapse and navigation scope', async ({
  page,
  isMobile,
}) => {
  const id = (name: string) => page.getByTestId(name)
  await page.goto('/achievement')
  if (isMobile) await id('打开导航').click()
  const group = page.locator('.sub-navigation > button').first()
  await group.click()
  await id('搜索成就').fill('行于未明')
  await id('app-nav-quests').click()
  const search = page.getByPlaceholder('搜索任务')
  await search.fill('快递员')
  const series = page.locator('[data-quest-series="couriers"]')
  await series.click()
  await id('quest-status').uncheck()
  await id('app-nav-echo-map').click()
  if (isMobile) await id('map-open').click()
  const echoes = id('echo-list')
  await echoes.getByText('暗鬃狼', { exact: true }).click()
  await echoes.evaluate((el) => {
    el.scrollTop = 840
  })
  await id('app-nav-achievements').click()
  await expect(group).toHaveAttribute('data-selected', 'true')
  await expect(id('搜索成就')).toHaveValue('行于未明')
  await page.reload()
  await expect(group).toHaveAttribute('data-selected', 'true')
  await id('app-nav-quests').click()
  await expect(search).toHaveValue('快递员')
  await expect(id('quest-status')).not.toBeChecked()
  await expect(series).toHaveAttribute('data-expanded', 'false')
  await id('app-nav-echo-map').click()
  await expect(echoes).toBeVisible()
  await expect(id('selected-echoes').locator('button')).toHaveCount(1)
  await expect(echoes).toHaveJSProperty('scrollTop', 840)
})

for (const [path, tab, listId] of [
  ['/achievement', 'achievements', '成就列表'],
  ['/quest', 'quests', 'quest-list'],
] as const) {
  test(tab + ' restores the visible virtual row after navigation and reload', async ({ page }) => {
    await page.goto(path)
    const list = page.getByTestId(listId)
    await expect(list.locator('[data-index]').first()).toBeVisible()
    await list.evaluate((el) => {
      el.scrollTop = 6200
    })
    await expect(list.locator('[data-index="0"]')).toHaveCount(0)
    const anchor = () =>
      list.evaluate((el) => {
        const top = el.getBoundingClientRect().top
        const row = Array.from(el.querySelectorAll<HTMLElement>('[data-index]')).find(
          (row) => row.getBoundingClientRect().bottom > top,
        )!
        return {
          index: row.dataset.index,
          offset: Math.round(row.getBoundingClientRect().top - top),
        }
      })
    await expect.poll(async () => (await anchor()).index).toBeTruthy()
    const before = await anchor()
    await page.getByTestId('app-nav-home').click()
    await page.getByTestId('app-nav-' + tab).click()
    await expect.poll(anchor).toEqual(before)
    await page.reload()
    await expect.poll(anchor).toEqual(before)
    const search =
      tab === 'quests' ? page.getByPlaceholder('搜索任务') : page.getByTestId('搜索成就')
    await search.fill('天')
    await expect(list).toHaveJSProperty('scrollTop', 0)
  })
}
