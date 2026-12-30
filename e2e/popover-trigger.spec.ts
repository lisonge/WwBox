import { expect, test } from '@playwright/test'
import { revealArchiveActions } from './select-helpers.ts'

test('opening a sibling preserves the first popover until an outside click or Escape', async ({
  page,
}) => {
  await page.goto('/achievement')
  const filter = page.getByTestId('版本筛选')
  const panel = page.getByTestId('版本筛选弹层')
  const account = page.getByTestId('账号档案')
  const options = page.locator('.w-select-popover:popover-open')
  await filter.click()
  await account.press('ArrowDown')
  await expect(options).toBeVisible()
  await expect(panel).toHaveAttribute('data-state', 'open')
  await page.keyboard.press('Escape')
  await expect(options).toHaveCount(0)
  await expect(panel).toHaveAttribute('data-state', 'open')
  await account.click()
  await expect(options).toBeVisible()
  await expect(panel).toHaveCount(0)
  await filter.click()
  await expect(options).toHaveCount(0)
  await expect(panel).toHaveAttribute('data-state', 'open')
})

test('clicks inside a nested popover stay inside its parent', async ({ page }) => {
  await page.route('**/src/main.tsx', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: "import '/e2e/fixtures/nested-popovers.tsx'",
    }),
  )
  await page.goto('/')
  const parent = page.getByTestId('parent')
  const child = page.getByTestId('child')
  await page.getByText('Toggle parent').click()
  await parent.getByText('Toggle child').click()
  await child.getByText('Child action').click()
  await expect(parent).toHaveAttribute('data-state', 'open')
  await expect(child).toHaveAttribute('data-state', 'open')
  await parent.getByText('Parent action').click()
  await expect(child).toHaveCount(0)
  await expect(parent).toHaveAttribute('data-state', 'open')
  await parent.getByText('Toggle child').click()
  await page.keyboard.press('Escape')
  await expect(child).toHaveCount(0)
  await expect(parent).toHaveAttribute('data-state', 'open')
  await page.keyboard.press('Escape')
  await expect(parent).toHaveCount(0)
})

test('version filter stays open when clicking successive checkbox labels', async ({ page }) => {
  await page.goto('/achievement')
  const notice = page.locator('.browser-compatibility-notice')
  if (await notice.isVisible()) await notice.locator('button').click()
  await page.getByTestId('版本筛选').click()
  const panel = page.getByTestId('版本筛选弹层')
  for (const version of ['3.8', '3.7', '3.6']) {
    const checkbox = panel.locator(`input[data-version="${version}"]`)
    await checkbox.locator('xpath=ancestor::label').locator('.w-checkbox-label').click()
    await expect(panel).toHaveAttribute('data-state', 'open')
    await expect(checkbox).toBeChecked()
  }
  await page.getByTestId('搜索成就').focus()
  await expect(panel).toHaveAttribute('data-state', 'open')
  await page.getByTestId('搜索成就').click()
  await expect(panel).toHaveCount(0)
})

for (const menu of [
  { trigger: '版本筛选', panel: '[data-testid="版本筛选弹层"]', compact: false },
  { trigger: '版本筛选', panel: '[data-testid="版本筛选弹层"]', compact: true },
]) {
  test(`${menu.trigger} toggles and dismisses from its trigger (compact=${menu.compact})`, async ({
    page,
    isMobile,
  }) => {
    if (menu.compact) await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/achievement')
    const trigger = page.getByTestId(menu.trigger)
    const panel = page.locator(menu.panel)
    const clickTrigger = () => (isMobile ? trigger.tap() : trigger.click())
    for (let attempt = 0; attempt < 2; attempt++) {
      await clickTrigger()
      await expect(trigger).toHaveAttribute('data-expanded', 'true')
      await expect(panel).toBeVisible()
      await clickTrigger()
      await expect(trigger).toHaveAttribute('data-expanded', 'false')
      await expect(panel).toHaveCount(0)
    }
    await clickTrigger()
    await trigger.press('Escape')
    await expect(panel).toHaveCount(0)
    await trigger.press('Enter')
    await expect(panel).toBeVisible()
    const outsideY = page.viewportSize()!.height - 2
    if (isMobile) await page.touchscreen.tap(2, outsideY)
    else await page.mouse.click(2, outsideY)
    await expect(panel).toHaveCount(0)
  })
}

test('settings select closes independently and navigation unmounts the popup', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings')
  const select = page.locator('.w-language-switch')
  await select.click()
  await expect(page.locator('.w-select-popover:popover-open')).toHaveCount(1)
  await select.press('Escape')
  await expect(page.locator('.w-select-popover')).toHaveCount(0)
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await select.click()
  const navigation = page.getByTestId('app-nav-home')
  if (isMobile) await navigation.tap()
  else await navigation.click()
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  await expect(page.locator('.w-select-popover')).toHaveCount(0)
})

test('archive actions stay open while hovering the menu and its tooltips', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Hover requires a mouse')
  await page.setViewportSize({ width: 600, height: 800 })
  await page.goto('/achievement')
  const trigger = page.getByTestId('档案更多操作')
  const menu = page.locator('.archive-actions-menu')
  await trigger.hover()
  await expect(menu).toBeVisible()
  await menu.getByTestId('删除档案').hover()
  await expect(menu.locator('.w-tooltip:popover-open')).toBeVisible()
  await expect(trigger).toHaveAttribute('data-expanded', 'true')
  await page.getByTestId('搜索成就').hover()
  await expect(menu).toHaveCount(0)
  await trigger.hover()
  await expect(menu).toBeVisible()
  await trigger.click()
  await expect(menu).toHaveCount(0)
})

test('archive deletion can be cancelled from both toolbar layouts', async ({ page, isMobile }) => {
  await page.goto('/achievement')
  const actions = page.locator('.topbar-records')
  await revealArchiveActions(page)
  await expect(page.getByTestId('export-achievement-file')).toBeVisible()
  await page.getByTestId('删除档案').click()
  await expect(page.locator('dialog[open]')).toBeVisible()
  await expect(page.locator('.archive-actions-menu')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(actions.getByTestId(isMobile ? '档案更多操作' : '删除档案')).toBeEnabled()
  await expect(page.locator('.topbar-actions').getByTestId('import-achievement-file')).toBeVisible()
})

test('version popup retains focus and dismisses on Escape or outside clicks', async ({ page }) => {
  await page.goto('/achievement')
  const trigger = page.getByTestId('版本筛选')
  const panel = page.getByTestId('版本筛选弹层')
  await trigger.focus()
  await trigger.press('Enter')
  await panel.locator('button').first().focus()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await panel.locator('button').first().focus()
  await page.getByTestId('搜索成就').focus()
  await expect(panel).toHaveAttribute('data-state', 'open')
  await page.getByTestId('搜索成就').click()
  await expect(panel).toHaveCount(0)
})

test('version popup animates on entry and remains mounted through exit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/achievement')
  const trigger = page.getByTestId('版本筛选')
  const panel = page.getByTestId('版本筛选弹层')
  const transitions = await trigger.evaluate(async (element) => {
    if (!(element instanceof HTMLButtonElement)) return []
    element.click()
    await new Promise(requestAnimationFrame)
    return document
      .querySelector('[data-testid="版本筛选弹层"]')
      ?.getAnimations()
      .map((animation) => (animation instanceof CSSTransition ? animation.transitionProperty : ''))
  })
  expect(transitions).toContain('opacity')
  await expect(panel).toBeVisible()
  await panel.evaluate((element) =>
    Promise.allSettled(element.getAnimations().map((animation) => animation.finished)),
  )
  await trigger.press('Escape')
  await expect(panel).toHaveAttribute('data-state', 'closing')
  await expect(panel).toHaveCount(0)
})
