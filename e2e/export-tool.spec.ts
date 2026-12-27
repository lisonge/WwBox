import { expect, test } from '@playwright/test'
import { revealArchiveActions, revealToolbarActions, selectValue } from './select-helpers.ts'
import { appLanguages } from '#src/i18n/resources.ts'

for (const language of ['zh-CN', 'en']) {
  test(`download link opens all three sources directly in ${language}`, async ({ page }) => {
    await page.addInitScript(
      (language) => localStorage.setItem('wwbox-language', language),
      language,
    )
    await page.goto('/achievement?download=1')
    await expect(page).toHaveURL('/achievement')
    const downloads = page.getByTestId('export-tool-download-dialog')
    await expect(downloads).toBeVisible()
    await expect(downloads.locator('a')).toHaveCount(3)
    await expect(page.getByTestId('export-tool-download-github')).toBeVisible()
    await expect(page.getByTestId('export-tool-download-quark')).toBeVisible()
    await expect(page.getByTestId('export-tool-download-baidu')).toBeVisible()
    await expect(page.getByTestId('export-tool-dialog')).toHaveCount(0)
    await page.getByTestId('close-export-tool-download-dialog').click()
    await expect(downloads).toHaveCount(0)
    await page.getByTestId('export-tool-intro').click()
    await expect(page.getByTestId('export-tool-dialog')).toBeVisible()
    await expect(downloads).toHaveCount(0)
    await page.getByTestId('export-tool-download').click()
    await expect(downloads.locator('a')).toHaveCount(language === 'zh-CN' ? 3 : 1)
    await page.reload()
    await expect(page.getByTestId('export-tool-intro')).toBeVisible()
    await expect(downloads).toHaveCount(0)
  })
}

test('export introduction opens, links to the video and download, and closes', async ({
  page,
  context,
}, testInfo) => {
  await context.route('https://www.bilibili.com/video/BV1p8sW6TEPJ/', (route) =>
    route.fulfill({ body: 'Video introduction' }),
  )
  await context.route('https://github.com/lisonge/WwBox/releases/latest', (route) =>
    route.fulfill({ body: 'Downloads' }),
  )
  await page.goto('/achievement')
  const trigger = page.getByTestId('export-tool-intro')
  await expect(page.getByTestId('import-achievement-file')).toBeVisible()
  await expect(trigger.locator('svg')).toHaveAttribute('data-icon', 'scan')
  const dialog = page.getByTestId('export-tool-dialog')
  await expect(dialog).toHaveCount(0)
  await trigger.click()
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('呜呜工具箱介绍')
  await expect(dialog).toContainText('下载并打开呜呜工具箱')
  await expect(page.getByTestId('export-tool-video')).toHaveText('观看介绍视频')
  await page.getByTestId('export-tool-download').click()
  const downloads = page.getByTestId('export-tool-download-dialog')
  await expect(downloads.locator('a')).toHaveCount(3)
  await expect(downloads).not.toContainText('提取码')
  const [release] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByTestId('export-tool-download-github').click(),
  ])
  await expect(release).toHaveURL('https://github.com/lisonge/WwBox/releases/latest')
  await release.close()
  await page.screenshot({
    path: testInfo.outputPath('download-sources.png'),
    animations: 'disabled',
  })
  await page.getByTestId('close-export-tool-download-dialog').click()
  await expect(downloads).toHaveCount(0)
  await expect(dialog).toBeVisible()
  const [video] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByTestId('export-tool-video').click(),
  ])
  await expect(video).toHaveURL('https://www.bilibili.com/video/BV1p8sW6TEPJ/')
  await video.close()
  await page.screenshot({
    path: testInfo.outputPath('export-introduction.png'),
    animations: 'disabled',
  })
  await page.getByTestId('close-export-tool-dialog').click()
  await expect(dialog).toHaveCount(0)
  await trigger.focus()
  await trigger.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await trigger.click()
  await page.mouse.click(2, 2)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

for (const language of appLanguages) {
  test(`download sources follow the ${language} UI language`, async ({ page }) => {
    await page.addInitScript(
      (language) => localStorage.setItem('wwbox-language', language),
      language,
    )
    await page.goto('/achievement')
    await page.getByTestId('export-tool-intro').click()
    await expect(page.getByTestId('export-tool-video')).not.toContainText(/Bilibili|B 站/)
    await page.getByTestId('export-tool-download').click()
    const downloads = page.getByTestId('export-tool-download-dialog')
    const chinese = language === 'zh-CN' || language === 'zh-TW'
    await expect(downloads.locator('a')).toHaveCount(chinese ? 3 : 1)
    await expect(page.getByTestId('export-tool-download-github')).toHaveAttribute(
      'href',
      'https://github.com/lisonge/WwBox/releases/latest',
    )
    if (chinese) {
      await expect(page.getByTestId('export-tool-download-quark')).toHaveAttribute(
        'href',
        'https://pan.quark.cn/s/2174c2b68b2c',
      )
      await expect(page.getByTestId('export-tool-download-baidu')).toHaveAttribute(
        'href',
        'https://pan.baidu.com/s/1gGEZLyB4nThy8zWKj4DIyw?pwd=w88p',
      )
    }
    await page.keyboard.press('Escape')
    await expect(downloads).toHaveCount(0)
    await expect(page.getByTestId('export-tool-dialog')).toBeVisible()
  })
}

test('compact archive actions and dedicated settings remain usable across widths', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/achievement')
  await expect(page.getByTestId('账号档案')).toBeVisible()
  await expect(page.getByTestId('import-achievement-file')).toBeVisible()
  await expect(page.locator('.topbar-records').getByTestId('档案更多操作')).toBeVisible()
  await expect(page.locator('.topbar-actions').getByTestId('export-achievement-file')).toHaveCount(
    0,
  )
  await expect(page.getByTestId('export-tool-intro')).toBeVisible()
  await expect(page.locator('.w-language-switch')).toHaveCount(0)
  await expect(page.locator('.topbar-actions > button')).toHaveCount(2)
  await revealArchiveActions(page)
  await expect(page.getByTestId('import-achievement-file')).toHaveText('')
  await expect(page.getByTestId('export-achievement-file')).toBeVisible()
  await expect(page.getByTestId('删除档案')).toBeVisible()
  await expect(page.locator('.archive-actions-menu .w-language-switch')).toHaveCount(0)
  await page.getByTestId('档案更多操作').press('Escape')
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('import-achievement-file').click()
  await page.getByTestId('import-select-local-file').click()
  await (await chooser).setFiles([])
  await expect(page.getByTestId('achievement-file-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.archive-actions-menu')).toHaveCount(0)
  await revealToolbarActions(page)
  await expect(
    page.locator('.viewer-actions-menu').getByTestId('export-achievement-file'),
  ).toHaveCount(0)
  await expect(page.locator('.viewer-actions-menu').getByTestId('删除档案')).toHaveCount(0)
  await expect(page.locator('.open-source-link')).toHaveText('开放源代码')
  await selectValue(page, page.getByTestId('theme-options'), 'dark')
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await selectValue(page, page.locator('.w-language-switch'), 'en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('settings-page')).toContainText('Theme')
  await page.getByTestId('settings-page').hover({ position: { x: 2, y: 2 } })
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  await page.screenshot({
    path: testInfo.outputPath('mobile-more-actions.png'),
    animations: 'disabled',
  })
  await page.locator('.w-language-switch').click()
  await page.locator('.w-language-switch').press('Escape')
  await expect(page.locator('.w-select-popover')).toHaveCount(0)
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('app-nav-achievements').click()
  await page.getByTestId('export-tool-intro').click()
  await expect(page.getByTestId('export-tool-dialog')).toContainText('About WwBox')
  await page.screenshot({
    path: testInfo.outputPath('mobile-dark-introduction.png'),
    animations: 'disabled',
  })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('export-tool-dialog')).toHaveCount(0)

  for (const width of [320, 390, 600, 767, 768, 900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(page.locator('.w-language-switch')).toHaveCount(0)
    const actions = page.locator('.topbar-records')
    await expect(
      actions.getByTestId('档案更多操作').or(actions.getByTestId('share-achievements')),
    ).toBeVisible()
    if (width >= 768) {
      await expect(
        page.locator('.topbar-actions').getByTestId('import-achievement-file'),
      ).toBeVisible()
    }
    const controls = page.locator('.topbar button:visible, .topbar a:visible')
    const bounds = await controls.evaluateAll((elements) =>
      elements.map((element) => {
        const { left, right, width } = element.getBoundingClientRect()
        return { left, right, width }
      }),
    )
    expect(
      bounds.every((box) => box.left >= 0 && box.right <= width && box.width > 0),
      JSON.stringify({ width, bounds }),
    ).toBe(true)
    expect(
      await page
        .locator('.topbar')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true)
  }
})
