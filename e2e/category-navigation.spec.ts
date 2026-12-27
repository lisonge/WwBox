import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { buildAchievementCatalog, readCatalog } from '#root/build/public-catalog.ts'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  const body = JSON.stringify(buildAchievementCatalog(await readCatalog()))
  await page.route(catalogMetadata.url, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body,
    }),
  )
})

async function openNavigation(page: import('@playwright/test').Page) {
  const menu = page.getByTestId('打开导航')
  if (await menu.isVisible()) await menu.click()
}

test('category scope clears child selection, keeps other filters, and resets scrolling', async ({
  page,
}) => {
  await page.goto('/achievement')
  const list = page.getByTestId('成就列表')
  await expect(list).toBeVisible()
  const allCount = await list.getAttribute('data-count')
  const overview = await page.locator('.nav-overview').textContent()
  await openNavigation(page)
  const categories = page.locator('button.category-nav-row')
  await expect(categories).toHaveCount(4)
  for (let index = 0; index < 4; index++) {
    if (index) await openNavigation(page)
    const category = categories.nth(index)
    await category.click()
    await expect(category).toHaveAttribute('data-selected', 'true')
    await expect(page.locator('.category-navigation [data-selected="true"]')).toHaveCount(1)
    await expect(page.locator('.nav-overview-heading')).toHaveCount(0)
    expect(Number(await list.getAttribute('data-count'))).toBeGreaterThan(0)
    const categoryId = Number(await category.getAttribute('data-category-id'))
    const validIds = await page.evaluate(async (categoryId) => {
      const path = '/src/stores/achievements/viewer.ts'
      const { useViewerStore } = await import(path)
      return useViewerStore
        .getState()
        .data.achievements.filter((item: { categoryId: number }) => item.categoryId === categoryId)
        .map((item: { id: number }) => item.id)
    }, categoryId)
    const shownIds = await list
      .locator('.achievement-row')
      .evaluateAll((rows) =>
        rows.map((row) => Number(row.getAttribute('data-testid')?.split(' ').at(-1))),
      )
    expect(shownIds.length).toBeGreaterThan(0)
    expect(shownIds.every((id) => validIds.includes(id))).toBe(true)
    await list.evaluate((element) => {
      element.scrollTop = 500
    })
  }
  await openNavigation(page)
  await categories.first().click()
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0)
  const categoryCount = await list.getAttribute('data-count')
  await openNavigation(page)
  const group = page.locator('.sub-navigation > button').first()
  await group.click()
  await expect(group).toHaveAttribute('data-selected', 'true')
  await expect(categories.first()).toHaveAttribute('data-selected', 'false')
  await expect(categories.first()).toHaveAttribute('data-active-parent', 'true')
  await openNavigation(page)
  await group.click()
  await expect(group).toHaveAttribute('data-selected', 'false')
  await expect(categories.first()).toHaveAttribute('data-active-parent', 'false')
  await expect(list).toHaveAttribute('data-count', allCount!)
  await openNavigation(page)
  await categories.first().click()
  await expect(list).toHaveAttribute('data-count', categoryCount!)
  await expect(page.getByTestId('scope-group')).toHaveCount(0)
  await page.getByTestId('搜索成就').fill('100101')
  await page.getByTestId('只看隐藏成就').check()
  await page.getByTestId('隐藏已完成').check()
  await openNavigation(page)
  await categories.last().click()
  await expect(page.getByTestId('搜索成就')).toHaveValue('100101')
  await expect(page.getByTestId('只看隐藏成就')).toBeChecked()
  await expect(page.getByTestId('隐藏已完成')).toBeChecked()
  await openNavigation(page)
  await categories.last().click()
  await expect(page.locator('.category-navigation [data-selected="true"]')).toHaveCount(0)
  await expect(page.getByTestId('搜索成就')).toHaveValue('100101')
  await expect(page.getByTestId('achievement-scope')).toHaveCount(0)
  await expect(page.locator('.nav-overview')).toHaveText(overview!)
})

test('category and child scope fit ten languages at narrow and wide widths', async ({
  page,
}, testInfo) => {
  test.setTimeout(120000)
  await page.goto('/achievement')
  await expect(page.getByTestId('成就列表')).toBeVisible()
  for (const language of ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'es', 'fr', 'pt', 'th']) {
    await page.evaluate(async (language) => {
      const path = '/src/stores/preferences.ts'
      const { usePreferencesStore } = await import(path)
      usePreferencesStore.getState().setLanguage(language)
    }, language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const width of [320, 600, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await openNavigation(page)
      const category = page.locator('button.category-nav-row').first()
      await category.click()
      await expect(category).toHaveAttribute('data-selected', 'true')
      if (await page.getByTestId('打开导航').isVisible())
        await expect(page.locator('.sidebar')).toHaveAttribute('data-open', 'false')
      await openNavigation(page)
      const group = page.locator('.sub-navigation > button').first()
      await group.click()
      await expect(group).toHaveAttribute('data-selected', 'true')
      expect(
        await page
          .locator('.nav-overview')
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true)
      await expect(page.getByTestId('achievement-scope')).toHaveCount(0)
      if (language === 'de' && width === 320)
        await page.screenshot({
          path: testInfo.outputPath('category-scope-narrow.png'),
          animations: 'disabled',
        })
    }
  }
})
