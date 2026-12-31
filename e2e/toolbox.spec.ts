import { catalogUrl, requestPath } from './catalog-helpers.ts'
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { installerBytes, mockInstaller } from './installer-helpers.ts'

test('home saves the Windows installer and reuses it until the dialog closes', async ({ page }) => {
  const requests = await mockInstaller(page)
  await page.goto('/')
  const saved = page.waitForEvent('download')
  await page.getByTestId('home-download-client').click()
  const file = await saved
  expect(file.suggestedFilename()).toBe('WwBox_1.2.3_x64-setup.exe')
  expect(await readFile(await file.path())).toEqual(installerBytes)
  const blob = file.url()
  expect(blob).toMatch(/^blob:/)
  const message = page.locator('.w-message[data-type="info"]')
  await expect(message).toBeVisible()
  await expect(message).toHaveText('已开始下载')
  await message.locator('.w-message-close').click()
  await expect(message).toHaveCount(0)
  const second = page.waitForEvent('download')
  await page.getByTestId('installer-save-again').click()
  const repeated = await second
  expect(repeated.url()).toBe(blob)
  expect(repeated.suggestedFilename()).toBe(file.suggestedFilename())
  expect(await readFile(await repeated.path())).toEqual(installerBytes)
  await expect(message).toBeVisible()
  await expect(message).toHaveText('已开始下载')
  expect(requests).toHaveLength(2)
  await page.getByTestId('installer-done').click()
  await expect(page.getByTestId('export-tool-download-dialog')).not.toBeVisible()
  expect(
    await page.evaluate(
      (url) =>
        fetch(url).then(
          () => true,
          () => false,
        ),
      blob,
    ),
  ).toBe(false)
  await expect(page.getByTestId('toolbox-home')).toContainText(
    '从游戏进程采集数据，筛选未完成成就，追踪收集进度',
  )
})

test('download failures and integrity mismatches allow retry without saving a bad file', async ({
  page,
}) => {
  await mockInstaller(page)
  await page.route(
    '**/wwbox-setup/-/**',
    (route) =>
      route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: 'invalid archive',
      }),
    { times: 1 },
  )
  await page.route('**/wwbox-setup/latest', (route) => route.abort(), { times: 1 })
  const downloads: string[] = []
  page.on('download', (file) => downloads.push(file.suggestedFilename()))
  await page.goto('/')
  await page.getByTestId('home-download-client').click()
  const dialog = page.getByTestId('export-tool-download-dialog')
  await expect(dialog).toContainText('无法下载安装包')
  const height = await dialog.evaluate((el) => el.clientHeight)
  await page.getByTestId('installer-start').click()
  await expect(dialog).toContainText('安装包校验失败')
  await expect(page.locator('.w-message')).toHaveCount(0)
  expect(downloads).toEqual([])
  await page.getByTestId('installer-start').click()
  await expect.poll(() => downloads).toEqual(['WwBox_1.2.3_x64-setup.exe'])
  await expect(dialog).toContainText('安装包已就绪')
  expect(await dialog.evaluate((el) => el.clientHeight)).toBe(height)
})

test('only the published installer path is accepted', async ({ page }) => {
  await mockInstaller(page, 'package/other/setup.exe')
  await page.goto('/')
  await page.getByTestId('home-download-client').click()
  await expect(page.getByTestId('export-tool-download-dialog')).toContainText('安装包校验失败')
  await expect(page.getByTestId('installer-save-again')).toHaveCount(0)
})

test('cancelling a pending download aborts the request and allows starting over', async ({
  page,
}) => {
  await mockInstaller(page)
  await page.route('**/wwbox-setup/-/**', () => {}, { times: 1 })
  await page.goto('/')
  const started = page.waitForRequest('**/wwbox-setup/-/**')
  await page.getByTestId('home-download-client').click()
  const request = await started
  const dialog = page.getByTestId('export-tool-download-dialog')
  await expect(dialog).toContainText('Windows x64 · v1.2.3')
  const height = await dialog.evaluate((el) => el.clientHeight)
  const aborted = page.waitForEvent('requestfailed', (r) => r === request)
  await page.getByTestId('installer-cancel').click()
  await aborted
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.w-message')).toHaveCount(0)
  const saved = page.waitForEvent('download')
  await page.getByTestId('home-download-client').click()
  expect((await saved).suggestedFilename()).toBe('WwBox_1.2.3_x64-setup.exe')
  expect(await dialog.evaluate((el) => el.clientHeight)).toBe(height)
})

test('the home QQ group opens on hover or tap, copies the number and links to QQ', async ({
  page,
  context,
  isMobile,
}) => {
  const inviteUrl = 'https://qm.qq.com/q/UR95nWFDAO'
  await context.route(inviteUrl, (route) => route.fulfill({ body: 'QQ' }))
  await page.goto('/')
  const trigger = page.getByTestId('home-qq-group')
  const panel = page.getByTestId('qq-group-popover')
  const open = () => (isMobile ? trigger.tap() : trigger.hover())
  await expect(trigger).toHaveText('交流 QQ 群')
  await open()
  await expect(panel.locator('canvas')).toBeInViewport()
  if (!isMobile) await panel.locator('canvas').hover()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()

  await open()
  const number = panel.getByTestId('qq-group-number')
  await expect(number).toHaveText('964266906')
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (value) => sessionStorage.setItem('copied', value)
  })
  const copy = () => (isMobile ? number.tap() : number.click())
  await copy()
  await expect(page.locator('.w-message[data-type="success"]')).toHaveText('已复制群号')
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe('964266906')
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new DOMException('Clipboard access denied', 'NotAllowedError')
    }
  })
  await copy()
  await expect(page.locator('.w-message[data-type="error"]')).toHaveText('复制群号失败')
  const join = panel.getByTestId('qq-group-join')
  await expect(join).toHaveText('点击加入群聊')
  if (!isMobile) {
    await join.hover()
    await page.mouse.move(0, 0)
    await expect(panel).toBeHidden()
    await open()
  }
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    isMobile ? join.tap() : join.click(),
  ])
  await expect(popup).toHaveURL(inviteUrl)
  await popup.close()
  await expect(panel).toBeHidden()
})

test('toolbox starts without achievement data and connects all feature pages', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(requestPath(request)))
  await page.goto('/')
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  await expect(page).toHaveTitle('呜呜工具箱')
  expect(requests).not.toContain(catalogUrl)
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name)),
  ).not.toContain('wwbox-achievements')
  await page.getByTestId('app-navigation').locator('a[href="/settings"]').click()
  await expect(page).toHaveTitle('设置')
  await expect(page.getByTestId('theme-options')).toBeVisible()
  await page.getByTestId('app-navigation').locator('a[href="/"]').click()
  await page.getByTestId('app-navigation').locator('a[href="/achievement"]').click()
  await expect(page.locator('.achievement-row').first()).toBeVisible()
  await page.reload()
  await expect(page.locator('.achievement-row').first()).toBeVisible()
  await page.getByTestId('app-navigation').locator('a[href="/"]').click()
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
})
