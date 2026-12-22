import { revealArchiveActions } from './select-helpers.ts'
import catalogMetadata from '#src/data/catalog-resource.json' with { type: 'json' }
import { createAchievementView, parseCatalog } from '#src/features/achievements/lib/model.ts'
import { readPreviewResponse, accountFixture, disableFilePickers } from './catalog-helpers.ts'
import { serializeCatalog } from '#root/build/public-catalog.ts'
import { selectValue, expectOptions } from './select-helpers.ts'
import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const localFixture = (file: string) =>
  new URL(`../artifacts/transfer-fixtures/${file}`, import.meta.url)

const archiveFixture = 'account-a.json'

test('real HTTP handoff persists before acknowledgement and survives refresh', async ({
  page,
}, info) => {
  const executable = fileURLToPath(
    new URL('../crates/transfer/target/debug/transfer-test-host.exe', import.meta.url),
  )
  const fixture = fileURLToPath(localFixture(archiveFixture))
  const ticketFile = info.outputPath('ticket.txt')
  const child = spawn(executable, ['serve', fixture, ticketFile], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (data) => {
    output += String(data)
  })
  child.stderr.on('data', (data) => {
    output += String(data)
  })
  try {
    let url = ''
    await expect
      .poll(async () => {
        try {
          url = await readFile(ticketFile, 'utf8')
          return url.startsWith('http://')
        } catch {
          return false
        }
      })
      .toBe(true)
    await page.goto('/achievements')
    await expect(page.getByTestId('completed-astrite')).toHaveText('0')
    await expect(page.locator('.nav-overview .nav-count')).toHaveText('0/1406')
    // Desktop can reuse an existing tab: a fragment-only navigation must be handled.
    await page.goto(url)
    const dialog = page.getByTestId('desktop-import-dialog')
    await expect(dialog).toBeVisible()
    expect(new URL(page.url()).hash).toBe('')
    await dialog.getByTestId('cancel-desktop-import').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.nav-overview .nav-count')).toHaveText('0/1406')
    expect(output).not.toContain('Received')
    await page.goto(url)
    // Lost acknowledgement must preserve the saved data and permit retry without refetching.
    await page.route('**/v1/ack', (route) => route.abort(), { times: 1 })
    await dialog.getByTestId('confirm-desktop-import').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.w-message[data-type="success"]')).toHaveText('成就档案已导入并保存')
    await expect(
      page.getByText('档案已保存，桌面确认未完成，可重试确认', { exact: true }),
    ).toBeVisible()
    expect(output).not.toContain('Received')
    await page.route('**/v1/export', (route) => route.abort())
    const retry = page.getByText('重试确认', { exact: true })
    await retry.click()
    await expect.poll(() => output).toContain('Received')
    await expect(retry).toHaveCount(0)
    await expect(page.getByTestId('completed-astrite')).toHaveText('5')
    await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')
    await page.reload()
    await expect(page.getByTestId('completed-astrite')).toHaveText('5')
    await expect(page.locator('.nav-overview .nav-count')).toHaveText('1/1406')
    await page.getByTestId('隐藏已完成').click()
    await expect(page.getByTestId('成就列表')).toHaveAttribute('data-count', '1413')
    await page.screenshot({ path: info.outputPath('received.png'), fullPage: false })
  } finally {
    child.kill()
  }
})

test('public preview has no account progress and malformed ticket is cleared', async ({ page }) => {
  const response = await page.request.get(catalogMetadata.url)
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
  await page.goto('/achievements#handoff=v1&port=99999&key=wrong')
  await expect(page.getByText('接收链接无效，请从桌面程序重新发送', { exact: true })).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
})

test('late catalog response cannot replace an imported account', async ({ page }) => {
  const archive = createAchievementView(parseCatalog(JSON.parse(await serializeCatalog())))
  archive.uid = '10001'
  archive.completedCount = 1
  archive.starCount = 5
  for (const item of archive.achievements) {
    const done = item.id === 100402
    Object.assign(item, {
      currentProgress: done ? 1 : 0,
      maxProgress: 1,
      hasGetReward: done,
      status: done ? 'reward_claimed' : 'in_progress',
      visibleForAccount: true,
    })
  }
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(catalogMetadata.url, async (route) => {
    await pending
    await route.continue()
  })
  try {
    await page.goto('/achievements')
    await page.getByTestId('导入成就 JSON 文件').setInputFiles({
      name: 'account.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(accountFixture(archive))),
    })
    const response = page.waitForResponse(catalogMetadata.url)
    release()
    await response
    await expect(page.locator('.w-message[data-type="success"]')).toHaveText('成就档案已导入并保存')
    await expect(page.getByTestId('completed-astrite')).toHaveText('5')
    const importedCount = await page.locator('.nav-overview .nav-count').textContent()
    expect(importedCount).toMatch(/^1\//)
    await expect(page.getByTestId('completed-astrite')).toHaveText('5')
    await expect(page.locator('.nav-overview .nav-count')).toHaveText(importedCount!)
  } finally {
    release()
  }
})

test('sequential v3 desktop handoffs select the new UID and download its data', async ({
  page,
}, info) => {
  const firstFixture = 'account-a.json'
  const secondFixture = 'account-b.json'
  const executable = fileURLToPath(
    new URL('../crates/transfer/target/debug/transfer-test-host.exe', import.meta.url),
  )
  async function readAccount(file: string, uid: string) {
    const snapshot = JSON.parse((await readFile(localFixture(file), 'utf8')).replace(/^\uFEFF/, ''))
    return { ...snapshot, uid }
  }
  const [accountA, accountB] = await Promise.all([
    readAccount(firstFixture, '10001'),
    readAccount(secondFixture, '10002'),
  ])
  await page.addInitScript(disableFilePickers)
  await page.goto('/achievements')
  for (const [index, payload] of [accountA, accountB, accountB].entries()) {
    const file = info.outputPath('account-' + index + '.json')
    const ticket = info.outputPath('ticket-' + index + '.txt')
    await writeFile(file, JSON.stringify(payload))
    const child = spawn(executable, ['serve', file, ticket], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += String(chunk)
    })
    try {
      let url = ''
      await expect
        .poll(async () => {
          try {
            url = await readFile(ticket, 'utf8')
            return url.startsWith('http://')
          } catch {
            return false
          }
        })
        .toBe(true)
      await page.goto(url)
      await page.getByTestId('confirm-desktop-import').click()
      await expect.poll(() => output).toContain('Received')
      await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:' + payload.uid)
      await expect(page.locator('.nav-overview .nav-count')).toHaveText(
        `${payload.completedCount}/1406`,
      )
      await expectOptions(page, '账号档案', index === 0 ? 2 : 3)
    } finally {
      child.kill()
    }
  }
  await page.reload()
  await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:10002')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText('2/1406')
  const downloaded = page.waitForEvent('download')
  await revealArchiveActions(page)
  await page.getByTestId('export-achievement-file').click()
  const download = await downloaded
  const payload = JSON.parse(await readFile((await download.path())!, 'utf8'))
  expect(payload).toEqual(accountB)
  await selectValue(page, page.getByTestId('账号档案'), 'uid:10001')
  await expect(page.locator('.nav-overview .nav-count')).toHaveText(
    `${accountA.completedCount}/1406`,
  )
})
