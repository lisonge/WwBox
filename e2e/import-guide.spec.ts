import { catalogUrl, accountFixture, readPreviewResponse } from './catalog-helpers.ts'
import { expect, test } from '@playwright/test'
import { revealArchiveActions } from './select-helpers.ts'
import { appLanguages } from '#src/i18n/resources.ts'
import { mockInstaller } from './installer-helpers.ts'

test.beforeEach(async ({ page }) => {
  await mockInstaller(page)
  await page.addLocatorHandler(page.locator('.browser-compatibility-notice'), async (notice) => {
    await notice.locator('button').click()
  })
})

for (const language of appLanguages) {
  test(`import guide and tool navigation in ${language}`, async ({ page }) => {
    await page.addInitScript(
      (language) => localStorage.setItem('wwbox-language', language),
      language,
    )
    await page.goto('/achievement')
    await revealArchiveActions(page)
    await page.getByTestId('import-achievement-file').click()
    const guide = page.getByTestId('achievement-file-dialog')
    await expect(guide).toBeVisible()
    await expect(guide).toContainText('JSON')
    await expect(guide).not.toContainText('ui.importFileGuide')
    await page.getByTestId('import-view-export-tool').click()
    await expect(guide).toHaveCount(0)
    await expect(page.locator('dialog[open]')).toHaveCount(1)
    await page.getByTestId('export-tool-download').click()
    await expect(page.getByTestId('export-tool-dialog')).toHaveCount(0)
    await expect(page.locator('dialog[open]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('export-tool-dialog')).toBeVisible()
    await page.getByTestId('close-export-tool-dialog').click()
    await expect(guide).toBeVisible()
    const chooser = page.waitForEvent('filechooser')
    await page.getByTestId('import-select-local-file').click()
    await (await chooser).setFiles([])
    await expect(guide).toBeVisible()
    await page.getByTestId('close-achievement-file-dialog').click()
    await expect(guide).toHaveCount(0)
    await revealArchiveActions(page)
    await page.getByTestId('import-achievement-file').click()
    await page.keyboard.press('Escape')
    await expect(guide).toHaveCount(0)
    await revealArchiveActions(page)
    await page.getByTestId('import-achievement-file').click()
    await expect(guide).toBeVisible()
    await page.mouse.click(2, 2)
    await expect(guide).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(guide).toHaveCount(0)
  })
}

test('selected invalid file closes the guide and reports a format error', async ({ page }) => {
  await page.goto('/achievement')
  await revealArchiveActions(page)
  await page.getByTestId('import-achievement-file').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('import-select-local-file').click()
  await (
    await chooser
  ).setFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') })
  await expect(page.getByTestId('achievement-file-dialog')).toHaveCount(0)
  await expect(page.getByText('JSON 格式错误，请选择完整的导出文件')).toBeVisible()
})

test('local file selection imports an account and preserves older archive confirmation', async ({
  page,
}, testInfo) => {
  await page.goto('/achievement')
  const catalog = await readPreviewResponse(await page.request.get(catalogUrl))
  async function selectFile(capturedAt: string) {
    await revealArchiveActions(page)
    await page.getByTestId('import-achievement-file').click()
    const guide = page.getByTestId('achievement-file-dialog')
    await expect(guide).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('import-guide.png'), animations: 'disabled' })
    const chooser = page.waitForEvent('filechooser')
    await page.getByTestId('import-select-local-file').click()
    await (
      await chooser
    ).setFiles({
      name: 'achievements.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(accountFixture({ ...catalog, uid: '10001', capturedAt }))),
    })
    await expect(guide).toHaveCount(0)
  }
  await selectFile('2020-01-02T00:00:00Z')
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:10001')
  await selectFile('2020-01-01T00:00:00Z')
  await expect(page.getByTestId('旧档案导入确认')).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await page.getByTestId('取消导入旧档案').click()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:10001')
})

test('dialog navigation never automatically focuses controls and preserves explicit keyboard focus', async ({
  page,
}) => {
  await page.goto('/achievement')
  await revealArchiveActions(page)
  await page.getByTestId('import-achievement-file').click()
  const guide = page.getByTestId('achievement-file-dialog')
  const focusedControl = page.locator(
    '.w-dialog button:focus, .w-dialog a:focus, .w-dialog input:focus',
  )
  await expect(guide).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await page.getByTestId('import-view-export-tool').click()
  await expect(page.getByTestId('export-tool-dialog')).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await page.getByTestId('export-tool-download').click()
  await expect(page.getByTestId('export-tool-download-dialog')).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('export-tool-dialog')).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(guide).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await expect(page.locator('.w-tooltip')).toHaveCount(0)
  await expect(page.getByTestId('export-tool-dialog')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(focusedControl).toHaveCount(1)
  await page.getByTestId('import-view-export-tool').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('export-tool-dialog')).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(guide).toBeVisible()
  await expect(focusedControl).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(guide).toHaveCount(0)
  await expect(page.locator('[data-testid="import-achievement-file"]:focus')).toHaveCount(0)
})
