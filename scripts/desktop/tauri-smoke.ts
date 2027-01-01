import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const root = fileURLToPath(new URL('../../', import.meta.url))
const directory = `${root}artifacts/tauri-smoke`
await mkdir(`${directory}/accounts`, { recursive: true })
await writeFile(
  `${directory}/settings.json`,
  JSON.stringify({
    gamePath: '',
    language: 'zh-CN',
    theme: 'dark',
    zoom: 1,
  }),
)
const payload = {
  schemaVersion: 3,
  kind: 'account-progress',
  complete: true,
  uid: '123456789',
  capturedAt: '2026-01-01T00:00:00Z',
  resourceFingerprint: '0'.repeat(64),
  count: 1,
  completedCount: 0,
  starCount: 0,
  achievements: [
    {
      id: 100101,
      previousId: 0,
      nextId: 0,
      currentProgress: 0,
      maxProgress: 1,
      hasGetReward: false,
      finishTimeRaw: null,
    },
  ],
  groupStates: [],
}
await writeFile(`${directory}/accounts/123456789.json`, JSON.stringify(payload))
// Exercise a relocatable Debug build without editing the developer's active UI.
const debug = `${root}src-tauri/target/debug`
const app = `${directory}/app`
await cp(`${debug}/frontend`, `${app}/frontend`, { recursive: true })
await cp(`${debug}/wwbox.exe`, `${app}/wwbox.exe`)
const child = spawn(`${app}/wwbox.exe`, [], {
  cwd: root,
  windowsHide: true,
  env: {
    ...process.env,
    WUWA_TAURI_DATA_DIR: directory,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9226',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let output = ''
child.stdout.on('data', (data) => {
  output += data
})
child.stderr.on('data', (data) => {
  output += data
})
try {
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error(`Tauri exited: ${child.exitCode}\n${output}`)
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:9226', {
        timeout: 1000,
      })
      break
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  assert(browser, `Tauri CDP unavailable\n${output}`)
  try {
    const page = browser.contexts()[0].pages()[0]
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const invoke = <T>(method: string, params: unknown = null) =>
      page.evaluate(
        async ({ method, params }) => {
          const host = (
            window as unknown as {
              __TAURI_INTERNALS__: {
                invoke<T>(name: string, args: unknown): Promise<T>
              }
            }
          ).__TAURI_INTERNALS__
          return host
            .invoke<T>(
              method.replaceAll('.', '_').replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()),
              params === null ? {} : { request: params },
            )
            .catch((error: unknown) => {
              throw new Error(JSON.stringify(error))
            })
        },
        { method, params },
      )
    await expect(page.getByTestId('toolbox-home')).toBeVisible()
    const versionFile = `${app}/frontend/version.txt`
    const version = (await readFile(`${root}dist/version.txt`, 'utf8')).trim()
    assert.equal(await page.evaluate(() => window.__WUWA_HOST__?.frontendVersion), version)
    const entry = `${app}/frontend/index.html`
    const html = await readFile(entry, 'utf8')
    await writeFile(entry, html.replace('<html ', '<html data-smoke="automatic" '))
    await writeFile(versionFile, '0.1.12345')
    await expect(page.locator('html')).toHaveAttribute('data-smoke', 'automatic')
    assert.equal(await page.evaluate(() => window.__WUWA_HOST__?.frontendVersion), '0.1.12345')
    await writeFile(entry, html.replace('<html ', '<html data-smoke="manual" '))
    await page.keyboard.press('Control+r')
    await expect(page.locator('html')).toHaveAttribute('data-smoke', 'manual')
    await writeFile(entry, html)
    await writeFile(versionFile, version)
    await page.waitForFunction(
      (expected) => window.__WUWA_HOST__?.frontendVersion === expected,
      version,
      { timeout: 5000 },
    )
    await expect(page.getByTestId('toolbox-home')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible')
    await page.screenshot({ path: `${directory}/home.png` })
    await page.getByTestId('app-navigation').locator('a[href="/achievement"]').click()
    // Reset the previous run's persisted search before testing list scrolling.
    await page.getByTestId('搜索成就').fill('')
    await expect(page.locator('.achievement-row').first()).toBeVisible()
    const browserCommands = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json -Compress`,
      ],
      { encoding: 'utf8', windowsHide: true },
    )
    const browserProcesses = JSON.parse(browserCommands)
    assert(
      [browserProcesses]
        .flat()
        .some(
          (process) =>
            process.ParentProcessId === child.pid &&
            process.CommandLine.includes('ElasticOverscroll'),
        ),
      'WebView2 must disable elastic overscroll',
    )
    const scrollList = page.getByTestId('成就列表')
    await scrollList.hover()
    await page.mouse.wheel(0, 450)
    await expect.poll(() => scrollList.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    await page.mouse.wheel(0, -1000)
    await expect.poll(() => scrollList.evaluate((element) => element.scrollTop)).toBe(0)

    await page.getByTestId('账号档案').click()
    await page.locator('.w-select-option[data-value="uid:123456789"]').click()
    // The search and completion filter both persist across reloads.
    await page.getByTestId('隐藏已完成').uncheck()
    await page.getByTestId('搜索成就').fill('抛瓦！')
    await page.getByTestId('查看成就详情 100101').click()
    await page.getByTestId('编辑成就完成状态').click()
    await expect
      .poll(
        async () =>
          JSON.parse(await readFile(directory + '/accounts/123456789.json', 'utf8')).completedCount,
      )
      .toBe(1)
    await page.getByTestId('关闭详情').click()
    await page.reload()
    await expect(page.getByTestId('账号档案')).toHaveAttribute('data-value', 'uid:123456789')
    await expect(page.getByTestId('查看成就详情 100101')).toBeVisible()
    await page.getByTestId('app-navigation').locator('a[href="/"]').click()
    await page.getByTestId('app-navigation').locator('a[href="/settings"]').click()
    await expect(page.locator('#game-path')).toBeEditable()
    for (const button of ['desktop-check-update', 'frontend-check-update']) {
      await page.getByTestId(button).click()
      const message = page.getByText('此构建不支持此更新操作')
      await expect(message).toBeVisible()
      await page.locator('.w-message-close').click()
      await expect(message).toBeHidden()
    }
    await page.getByTestId('app-navigation').locator('a[href="/"]').click()
    await page.getByTestId('app-nav-achievements').click()
    await page.getByTestId('capture-open').click()
    await expect(page.getByTestId('capture-start')).toBeVisible()
    await expect(page.locator('#game-path')).toBeEnabled()
    const picker = page.getByTestId('game-install-dialog')
    if (await picker.isVisible()) {
      const confirm = picker.getByTestId('game-install-confirm')
      await expect(confirm).toBeDisabled()
      await picker.getByTestId('game-install-path').first().click()
      await expect(confirm).toBeEnabled()
      await picker.screenshot({ path: `${directory}/install-picker.png` })
      await confirm.click()
      await expect(picker).toBeHidden()
      await expect(page.getByTestId('game-channel')).toBeVisible()
      await expect(page.getByTestId('capture-dialog')).toBeVisible()
    }
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.getByTestId('desktop-check-update')).toHaveCount(0)
    const info = await invoke<{
      updatesConfigured: boolean
      protocolMajor: number
      frontendVersion: string
      capabilities: Record<string, number>
    }>('host.info')
    assert.equal(info.protocolMajor, 3)
    assert.equal(info.updatesConfigured, false)
    const frontendStatus = () => invoke<{ status: string }>('frontend.status')
    assert.equal((await frontendStatus()).status, 'idle')
    await invoke('frontend.check')
    await assert.rejects(invoke('frontend.apply'))
    assert.equal((await frontendStatus()).status, 'idle')
    assert.deepEqual(await invoke('update.check'), { status: 'updateNotConfigured' })
    await assert.rejects(invoke('zoom.adjust', { direction: 'larger' }))
    await assert.rejects(invoke('game.channel'))
    await assert.rejects(invoke('game.channel', { gamePath: 123 }))
    await assert.rejects(invoke('unknown.command'))
    await assert.rejects(
      invoke('achievement.networkRead', { gamePath: '' }),
      (error: unknown) =>
        JSON.stringify(error).includes('invalidGamePath') ||
        String(error).includes('invalidGamePath'),
    )
    const install = `${directory}/global-install`
    const gamePath = `${install}/Wuthering Waves.exe`
    const binaries = `${install}/Client/Binaries/Win64`
    await mkdir(binaries, { recursive: true })
    await writeFile(gamePath, '')
    await writeFile(`${binaries}/Client-Win64-Shipping.exe`, '')
    await writeFile(`${install}/launcherDownloadConfig.json`, JSON.stringify({ appId: 50004 }))
    await assert.rejects(invoke('achievement.networkRead', { gamePath }), /globalUnsupported/)
    assert.equal((await invoke<{ busy: boolean }>('state.get')).busy, false)
    assert.deepEqual(await invoke('quest.localRead', { gamePath }), { status: 'unavailable' })
    assert.equal((await invoke<{ busy: boolean }>('state.get')).busy, false)
    assert.equal(info.capabilities['game.channel'], 1)
    assert.equal(info.capabilities['achievement.network'], 2)
    assert.equal(info.capabilities['quest.local'], 1)
    assert.equal(info.frontendVersion, version)
    const state = await invoke<{ history: { id: string; uid: string }[] }>('state.get')
    assert(state.history.some((entry) => entry.uid === payload.uid))
    assert.equal(await invoke('zoom.get'), 100)
    await page.keyboard.press('Escape')
    await page.getByTestId('app-nav-settings').click()
    const zoomPanel = page.getByTestId('desktop-zoom')
    assert.equal(await invoke('zoom.adjust', { direction: 'in' }), 110)
    await expect(zoomPanel).toContainText('110%')
    assert.equal(JSON.parse(await readFile(`${directory}/settings.json`, 'utf8')).zoom, 1.1)
    await page.getByTestId('zoom-value').click()
    await expect(zoomPanel).toContainText('100%')
    const normalPixelRatio = await page.evaluate(() => devicePixelRatio)
    await page.getByTestId('zoom-out').click()
    await expect(page.getByTestId('zoom-value')).toHaveText('90%')
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeLessThan(normalPixelRatio)
    for (const percent of [80, 75, 67, 50, 33, 25]) {
      await page.getByTestId('zoom-out').click()
      await expect(page.getByTestId('zoom-value')).toHaveText(`${percent}%`)
    }
    await expect(page.getByTestId('zoom-out')).toBeDisabled()
    await page.getByTestId('zoom-value').click()
    await expect(page.getByTestId('zoom-value')).toHaveText('100%')
    await invoke('theme.set', { dark: false, auto: true })
    const systemDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
    await page.getByTestId('theme-light').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.getByTestId('theme-dark').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByTestId('theme-auto').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', systemDark ? 'dark' : 'light')
    await expect(page.locator('#game-path')).toHaveCount(1)
    await page.locator('#game-path').fill('C:/Smoke/Game.exe')
    await expect
      .poll(async () => JSON.parse(await readFile(`${directory}/settings.json`, 'utf8')).gamePath)
      .toBe('C:/Smoke/Game.exe')
    await page.locator('#game-path').fill('')
    await expect
      .poll(async () => JSON.parse(await readFile(`${directory}/settings.json`, 'utf8')).gamePath)
      .toBe('')
    await invoke('preferences.save', { language: 'en', theme: 'light' })
    await invoke('settings.save', { gamePath: '' })
    const savedSettings = JSON.parse(await readFile(`${directory}/settings.json`, 'utf8'))
    assert.equal(savedSettings.language, 'en')
    assert.equal(savedSettings.theme, 'light')
    assert.equal(savedSettings.gamePath, '')
    await page.evaluate(() => {
      localStorage.setItem('wuwa-language', 'zh-CN')
      localStorage.setItem('wuwa-theme', 'dark')
    })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(page.locator('#game-path')).toBeEditable()
    await page.getByTestId('app-nav-achievements').click()
    await page.getByTestId('capture-open').click()
    await expect(page.locator('#game-path')).toBeEnabled()
    if (await picker.isVisible()) {
      await page.keyboard.press('Escape')
      await expect(picker).toBeHidden()
    }
    await page.locator('#game-path').fill('')
    await page.getByTestId('capture-start').click()
    await expect(page.getByTestId('capture-start')).toBeVisible()
    await expect(page.getByTestId('capture-dialog')).toBeVisible()
    await expect(page).toHaveURL(/\/achievement$/)
    const detected = await invoke<string | null>('game.detect')
    if (detected) {
      const channel = await invoke<string>('game.channel', { gamePath: detected })
      assert(
        [
          'official',
          'wegame',
          'bilibili',
          'global',
          'globalOfficial',
          'globalSteam',
          'globalEpic',
          'unknown',
        ].includes(channel),
      )
    }
    await page.evaluate(async () => {
      await (window as any).__TAURI_INTERNALS__.invoke('archive_delete', { key: 'uid:123456789' })
    })
    assert(
      !(await invoke<typeof state>('state.get')).history.some((entry) => entry.uid === payload.uid),
    )
    await page.screenshot({ path: `${directory}/window.png` })
    assert.deepEqual(errors, [])
    await writeFile(
      `${directory}/result.json`,
      JSON.stringify(
        {
          passed: true,
          checks: [
            'native bootstrap',
            'toolbox feature navigation',
            'automatic Debug UI reload, version refresh and manual Ctrl+R',
            'achievement catalog and route reload',
            'frontend bridge',
            'debug update checks disabled',
            'unified native archives',
            'zoom compatibility',
            'preference reload',
            'invalid game error',
            'capture channel restrictions and busy state reset',
            'game detection',
            'archive deletion',
          ],
          pageErrors: errors,
        },
        null,
        2,
      ),
    )
    console.log('Tauri native window smoke checks passed.')
  } finally {
    await browser.close()
  }
} finally {
  child.kill()
  await writeFile(`${directory}/host.log`, output)
}
