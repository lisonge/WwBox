import { expect, test } from '@playwright/test'

test('4.0 includes the New Federation groups and both new outro skill achievements', async ({
  page,
}) => {
  await page.goto('/achievement')
  await page.getByTestId('版本筛选').click()
  await page.locator('[data-version="4.0"]').check()
  const list = page.getByTestId('成就列表')
  await expect(list).toHaveAttribute('data-count', '111')
  const search = page.getByTestId('搜索成就')
  await search.click()
  await search.fill('曾存在的战区')
  await expect(list.getByText('Ⅳ -曾存在的战区-', { exact: true })).toBeVisible()
  for (const [id, title, role] of [
    ['302125', '青涩的誓言', '1513'],
    ['302126', '幽夜共舞', '1213'],
  ]) {
    await search.fill(title)
    const avatar = list.getByTestId(`成就卡片 ${id}`).locator('.achievement-role-avatars img')
    await expect(avatar).toHaveAttribute('data-role-id', role)
    await avatar.evaluate((img: HTMLImageElement) => img.decode())
  }
})

test('version filter closes on repeated trigger clicks without changing selection', async ({
  page,
  isMobile,
}) => {
  await page.goto('/achievement')
  const trigger = page.getByTestId('版本筛选')
  const popover = page.getByTestId('版本筛选弹层')
  const clickTrigger = () => (isMobile ? trigger.tap() : trigger.click())

  for (const selectedVersion of [null, '3.7']) {
    await clickTrigger()
    await expect(trigger).toHaveAttribute('data-expanded', 'true')
    await expect(popover).toBeVisible()
    if (selectedVersion) await popover.locator(`[data-version="${selectedVersion}"]`).check()
    await clickTrigger()
    await expect(trigger).toHaveAttribute('data-expanded', 'false')
    await expect(popover).toHaveCount(0)
    await expect(trigger).toHaveText(selectedVersion ?? '全部版本')
  }

  await clickTrigger()
  await expect(popover.locator('[data-version="3.7"]')).toBeChecked()
  await trigger.press('Escape')
  await expect(popover).toHaveCount(0)
})

test('multiple versions filter together with search and show on achievement cards', async ({
  page,
}) => {
  await page.goto('/achievement')
  const trigger = page.getByTestId('版本筛选')
  const popover = page.getByTestId('版本筛选弹层')
  const list = page.getByTestId('成就列表')
  const search = page.getByTestId('搜索成就')
  const versionOf = (id: number) =>
    list.getByTestId(`查看成就详情 ${id}`).locator('.achievement-version')
  const version38 = popover.locator('[data-version="3.8"]')
  const version37 = popover.locator('[data-version="3.7"]')
  const count38 = popover
    .locator('.w-checkbox:has([data-version="3.8"])')
    .getByTestId('version-count')
  const count37 = popover
    .locator('.w-checkbox:has([data-version="3.7"])')
    .getByTestId('version-count')

  await expect(trigger).toHaveText('全部版本')
  await trigger.click()
  await expect(count38).toHaveText('26')
  await expect(count37).toHaveText('72')
  await version37.check()
  await expect(trigger).toHaveText('3.7')
  await version38.check()
  await expect(trigger).toHaveText('3.8, 3.7')
  await expect(popover).toBeVisible()
  await expect(version37).toBeChecked()
  await expect(version38).toBeChecked()
  await expect(list).toHaveAttribute('data-count', '98')

  await search.click()
  await expect(popover).toBeHidden()
  await search.fill('行于未明')
  await expect(versionOf(200141)).toHaveText('3.7')
  await search.fill('独自一人在世界尽头')
  await expect(versionOf(200137)).toHaveText('3.8')
  await expect(versionOf(200137)).toHaveCSS('vertical-align', 'super')

  await trigger.click()
  await expect(count38).toHaveText('26')
  await expect(count37).toHaveText('72')
  await version38.uncheck()
  await expect(list).toHaveAttribute('data-count', '0')
  await popover.getByText('全部版本', { exact: true }).click()
  await expect(trigger).toHaveText('全部版本')
  await expect(version37).not.toBeChecked()
  await expect(search).toHaveValue('独自一人在世界尽头')
  await expect(versionOf(200137)).toHaveText('3.8')

  await version37.check()
  await expect(list).toHaveAttribute('data-count', '0')
  await search.click()
  await expect(popover).toBeHidden()
  await list.getByText('清除搜索与筛选', { exact: true }).click()
  await expect(trigger).toHaveText('全部版本')
  await expect(search).toHaveValue('')
})
