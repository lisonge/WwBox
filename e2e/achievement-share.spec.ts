import { expect, test } from '@playwright/test'
import { revealArchiveActions } from './select-helpers.ts'
import { catalogUrl, seedAccount, accountFixture, readPreviewResponse } from './catalog-helpers.ts'

test('a shared UID is imported once, then loads as an editable local archive', async ({
  page,
  request,
  browser,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (url) => sessionStorage.setItem('copied', url)
  })
  await page.goto('/achievement')
  const account = await readPreviewResponse(await request.get(catalogUrl))
  account.uid = '123456789'
  account.achievements.find((a) => a.id === 200711)!.status = 'reward_claimed'
  account.completedCount = 1
  await seedAccount(page, accountFixture(account))
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:123456789')
  const search = page.getByTestId('搜索成就')
  await search.fill('抛瓦！')
  await revealArchiveActions(page)
  await page.getByTestId('share-achievements').click()
  const dialog = page.getByTestId('achievement-share-dialog')
  await expect(dialog.locator('canvas')).toBeVisible()
  await expect(dialog).not.toContainText('UID 123456789')
  await expect(dialog).not.toContainText('1/1406')
  await page.getByTestId('copy-achievement-link').click()
  const url = new URL(await page.evaluate(() => sessionStorage.getItem('copied')!))
  expect(url.pathname).toMatch(/^\/achievement\/s\/1\.EA[\w-]+$/)
  await expect(dialog.locator('a')).toHaveAttribute('href', url.href)
  const receiver = await browser.newPage({ viewport: page.viewportSize(), locale: 'zh-CN' })
  try {
    await receiver.goto(url.href)
    await expect(receiver).toHaveURL(new URL('/achievement', url).href)
    const accountSelect = receiver.getByTestId('账号档案')
    await expect(accountSelect).toHaveAttribute('data-value', 'uid:123456789')
    await expect(receiver.getByTestId('share-import-dialog')).toHaveCount(0)
    await receiver.getByTestId('隐藏已完成').uncheck()
    await receiver.getByTestId('搜索成就').fill('恒定不变的星海')
    await expect(receiver.getByTestId('成就卡片 200710')).toHaveAttribute('data-completed', 'false')
    const selected = receiver.getByTestId('成就卡片 200711')
    await expect(selected).toHaveAttribute('data-completed', 'true')
    await selected.click({ position: { x: 12, y: 40 } })
    await expect(selected).toHaveAttribute('data-completed', 'false')
    await receiver.reload()
    await expect(selected).toHaveAttribute('data-completed', 'false')
    await expect(accountSelect).toHaveAttribute('data-value', 'uid:123456789')
    await expect(receiver.getByTestId('share-import-dialog')).toHaveCount(0)
  } finally {
    await receiver.close()
  }

  await page.keyboard.press('Escape')
  await page.getByTestId('隐藏已完成').uncheck()
  const first = page.getByTestId('成就卡片 100101')
  await first.click({ position: { x: 12, y: 40 } })
  await expect(first).toHaveAttribute('data-completed', 'true')
  await page.goto(url.href)
  await expect(page).toHaveURL('/achievement')
  await expect(page.getByTestId('share-import-dialog')).toContainText('UID 123456789')
  await expect(page.getByTestId('cancel-share-import')).toHaveText('保留本地档案')
  await expect(page.getByTestId('confirm-share-import')).toHaveText('覆盖本地档案')
  await page.getByTestId('cancel-share-import').click()
  await expect(first).toHaveAttribute('data-completed', 'true')
  await page.goto(url.href)
  await expect(page).toHaveURL('/achievement')
  await page.getByTestId('confirm-share-import').click()
  await expect(page.locator('.w-message[data-type="success"]').last()).toHaveText(
    '成就档案已导入并保存',
  )
  await expect(first).toHaveAttribute('data-completed', 'false')
  await page.reload()
  await expect(first).toHaveAttribute('data-completed', 'false')
  await expect(page.getByTestId('share-import-dialog')).toHaveCount(0)
})

test('default shares use the default archive and invalid shares leave it untouched', async ({
  page,
}) => {
  await page.goto('/achievement')
  await revealArchiveActions(page)
  await page.getByTestId('share-achievements').click()
  const dialog = page.getByTestId('achievement-share-dialog')
  await expect(dialog.locator('a')).toHaveAttribute('href', /\/achievement\/s\/1\.EAAAA$/)
  await expect(dialog).not.toContainText('UID')
  await page.goto('/achievement/s/1.BAABA')
  await expect(page).toHaveURL('/achievement')
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'default')
  await page.getByTestId('隐藏已完成').uncheck()
  const first = page.getByTestId('成就卡片 100101')
  await expect(first).toHaveAttribute('data-completed', 'true')
  await expect(page.getByTestId('share-import-dialog')).toHaveCount(0)
  await page.goto('/achievement/s/1.EAAAA')
  await expect(page).toHaveURL('/achievement')
  await expect(page.getByTestId('share-import-dialog')).toContainText('默认账号')
  await page.getByTestId('cancel-share-import').click()
  for (const token of ['1.EAA', '2.EAAAA', 'EAAAA']) {
    await page.goto('/achievement/s/' + token)
    await expect(page).toHaveURL('/achievement')
    await expect(page.locator('.w-message[data-type="error"]')).toBeVisible()
    await expect(page.getByTestId('share-import-dialog')).toHaveCount(0)
    await expect(first).toHaveAttribute('data-completed', 'true')
  }
})
