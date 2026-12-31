import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { readGamePoints } from '../scripts/echo-map/build-points.ts'
import { mapSharePath } from '../src/features/echo-map/share/index.ts'
import { mapTileOverrides } from '../src/features/echo-map/data/official-asset-urls.ts'
import { initialSession, type Session } from '../src/features/echo-map/domain/session.ts'
import type { MapPointLocations } from '../src/features/echo-map/domain/types.ts'
import { expect, test, type Locator, type Page } from '@playwright/test'

const points = await readGamePoints()
const pointsUrl = '/data/build/game-points.json'
const tile = PNG.sync.write(new PNG({ width: 1024, height: 1024, fill: true }))
const tileUrls = new Set<string>(
  Object.values(
    JSON.parse(readFileSync('data/echo-map/source/map-data.json', 'utf8')).source.tileUrls,
  ),
)
for (const { url } of Object.values(mapTileOverrides)) tileUrls.add(url)
const tilePattern = (url: URL) => tileUrls.has(url.href)

test.beforeEach(async ({ page }) => {
  await page.route('**/font/H7GBK-Heavy.ttf', (route) =>
    route.fulfill({
      path: 'src/assets/fonts/H7GBK-Heavy.ttf',
      contentType: 'font/ttf',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
})
const wolfTotal = String(
  points.echoLocations.filter((p) => p.members.some((m) => m.echoId === '390077033')).length,
)

function mapLink(patch: Partial<Session>) {
  return mapSharePath({ ...initialSession, ...patch }, false)
}

function hasRouteLines(page: Page) {
  return page.getByTestId('echo-canvas').evaluate((target) => {
    const canvas = target.querySelector<HTMLCanvasElement>('.route-lines canvas')
    if (!canvas) return false
    const ctx = canvas.getContext('2d')!
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data.some((v) => v !== 0)
  })
}

function savedMap(page: Page): Promise<Session> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('wwbox-view-map') ?? '{}').state)
}

async function savedZoom(page: Page) {
  const view = (await savedMap(page))?.viewport
  return view ? String(+view.zoom.toFixed(5)) : undefined
}

async function savedViewport(page: Page) {
  const view = (await savedMap(page))?.viewport
  return view && [...view.center, view.zoom].map((value) => +value.toFixed(5)).join(',')
}

test('the live basemap opens before points and keeps its viewport through hydration and retry', async ({
  page,
  isMobile,
}) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  let coverageRequests = 0
  await page.route(pointsUrl, async (route) => {
    if (++requests === 1) {
      await gate
      return route.fulfill({ status: 503 })
    }
    return route.continue()
  })
  await page.route('/data/build/map-coverage.json', (route) => {
    coverageRequests++
    return route.continue()
  })
  await page.route(tilePattern, (route) =>
    route.fulfill({
      body: tile,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  const canvas = page.getByTestId('echo-canvas')
  const viewport = canvas.locator('.ol-viewport')
  const loading = page.getByTestId('map-data-loading')
  const zoom = () => savedZoom(page)
  const firstTile = page.waitForResponse((response) => tilePattern(new URL(response.url())))
  try {
    await page.goto(
      mapLink({ echoes: ['390077033'], viewport: { center: [1370, -2570], zoom: 0 } }),
    )
    await firstTile
    await expect(loading).toHaveCount(1)
    await expect(canvas.locator('canvas').first()).toBeVisible()
    await viewport.evaluate((element) => element.setAttribute('data-instance', 'first'))
    await canvas.dblclick({ position: { x: 140, y: 200 } })
    await expect.poll(zoom).not.toBe('0')
  } finally {
    release()
  }
  if (isMobile) await page.getByTestId('map-open').click()
  const retry = page.getByTestId('map-data-retry')
  await expect(retry).toBeVisible()
  const before = await zoom()
  await retry.click()
  await expect(page.getByTestId('echo-list')).toBeVisible()
  await expect(page.getByTestId('plan-all')).toBeVisible()
  await expect(viewport).toHaveAttribute('data-instance', 'first')
  expect(await zoom()).toBe(before)
  await page.getByTestId('app-nav-home').click()
  await page.getByTestId('app-nav-echo-map').click()
  await expect(page.getByTestId('echo-list')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('echo-list')).toBeVisible()
  expect(requests).toBe(2)
  expect(coverageRequests).toBe(1)
})

test('map shares restore targets and copy the new URL', async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (value) => sessionStorage.setItem('copied', value)
  })
  await page.goto('/map/s/1.AAgF')
  await expect(page).toHaveURL('/map')
  await expect(page.getByTestId('app-nav-echo-map')).toHaveAttribute('data-selected', 'true')
  await page.getByTestId('share-map').click()
  const dialog = page.getByTestId('map-share-dialog')
  await expect(dialog.locator('canvas')).toBeVisible()
  await page.getByTestId('copy-map-link').click()
  const url = new URL(await page.evaluate(() => sessionStorage.getItem('copied')!))
  expect(url.pathname).toMatch(/^\/map\/s\/1\.[\w-]+$/)
  expect(url.search).toBe('')
  await expect(dialog.locator('a')).toHaveAttribute('href', url.href)
  await page.evaluate(() => localStorage.removeItem('wwbox-view-map'))
  await page.goto(url.href)
  await expect(page).toHaveURL('/map')
  if (isMobile) await page.getByTestId('map-open').click()
  await expect(page.getByTestId('echo-list').getByText('暗鬃狼', { exact: true })).toBeAttached()
  expect((await savedMap(page)).echoes).toEqual(['390077033'])
  await expect(page.getByTestId('plan-all')).toBeVisible()
  await page.getByTestId('map-info').click()
  await expect(page.getByTestId('map-info-share')).toBeVisible()
  await expect(page.locator('dialog[open] :is(canvas, a)')).toHaveCount(0)
  await page.getByTestId('map-info-share').click()
  await expect(dialog.locator('canvas')).toBeVisible()
  await expect(dialog.locator('a')).toHaveAttribute('href', url.href)
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
})

test('map sharing regenerates a planned route on a fresh device', async ({
  page,
  isMobile,
  browser,
}) => {
  await page.goto(mapLink({ echoes: ['390077033'], viewport: { center: [1370, -2570], zoom: 0 } }))
  if (isMobile) await page.getByTestId('map-open').click()
  await page.getByTestId('plan-all').click()
  await expect(page.getByTestId('clear-route')).toBeAttached()
  await page.getByTestId('share-map').click()
  const link = await page.getByTestId('map-share-dialog').locator('a').innerText()
  const receiver = await browser.newPage({
    viewport: isMobile ? { width: 1280, height: 800 } : { width: 390, height: 844 },
  })
  try {
    await receiver.goto(link)
    await expect(receiver).toHaveURL(new URL('/map', link).href)
    await expect(receiver.getByTestId('clear-route')).toBeAttached()
    await expect.poll(() => savedZoom(receiver)).toBe('0')
    await expect.poll(() => hasRouteLines(receiver)).toBe(true)
  } finally {
    await receiver.close()
  }
})

test('legacy map query parameters do not import selections', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('wwbox-view-map', JSON.stringify({ state: { echoes: ['390077033'] } })),
  )
  await page.goto('/map?share=1&echo=6000242')
  await expect(page.getByTestId('plan-all')).toBeAttached()
  expect((await savedMap(page)).echoes).toEqual(['390077033'])
})

test('unsupported map shares retain local selections', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('wwbox-view-map', JSON.stringify({ state: { echoes: ['390077033'] } })),
  )
  await page.goto('/map/s/100.AA')
  await expect(page).toHaveURL('/map')
  await expect(page.locator('.w-message')).toContainText('暂不支持')
  await expect(page.getByTestId('plan-all')).toBeAttached()
})

test('map selectors close on a second click or tap', async ({ page, isMobile }) => {
  await page.goto('/map')
  async function checkToggle(trigger: Locator) {
    const toggle = () => (isMobile ? trigger.tap() : trigger.click())
    await toggle()
    await expect(trigger).toHaveAttribute('data-expanded', 'true')
    await toggle()
    await expect(trigger).toHaveAttribute('data-expanded', 'false')
  }
  await checkToggle(page.getByTestId('cascader-trigger'))
  if (isMobile) await page.getByTestId('map-open').tap()
  await checkToggle(page.locator('button:has(.w-multi-select-values)'))
})

test('hovering the panel toggle keeps the map selector open', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The panel toggle is only shown on desktop')
  await page.goto('/map')
  await page.getByTestId('cascader-trigger').click()
  const menu = page.locator('[data-testid="cascader"]:popover-open')
  await expect(menu).toBeVisible()
  await page.getByTestId('map-panel-toggle').hover()
  await expect(page.locator('.w-tooltip:popover-open')).toHaveText('收起面板')
  await expect(menu).toBeVisible()
  await page.getByTestId('map-panel-toggle').click()
  await expect(menu).toHaveCount(0)
})

test('only C1/C3 Sonata members are selectable and select all respects filters', async ({
  page,
}, info) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'wwbox-view-map',
      JSON.stringify({ state: { sonatas: ['32'], costs: [4], echoes: ['6000245'] } }),
    ),
  )
  await page.goto('/map')
  if (info.project.name === 'mobile') await page.getByTestId('map-open').click()
  const list = page.getByTestId('echo-list')
  await expect(list.locator('input')).toHaveCount(163)
  await expect(page.locator('[data-map-panel] input[type="search"]')).toHaveCount(0)
  await expect(list.locator('input:disabled')).toHaveCount(0)
  await expect(page.getByTestId('selected-echoes')).toHaveCount(0)
  await expect(page.getByTestId('map-export')).toHaveCount(0)
  await expect(page.getByTestId('plan-all')).toHaveCount(0)
  await expect(page.getByText('C4', { exact: true })).toHaveCount(0)
  await page.getByText('合鸣套装', { exact: true }).click()
  const menu = page.locator('.w-popover:popover-open:has(.w-multi-select-values)')
  const sonatas = menu.locator('input[type="checkbox"]')
  const all = sonatas.first()
  await expect(menu.locator('input[type="text"], input[type="search"]')).toHaveCount(0)
  await expect(sonatas).toHaveCount(39)
  await expect(menu.getByText(/^\d+ \/ \d+$/)).toHaveCount(0)
  await expect(menu.getByText('碎梦亡鬼之魇')).toHaveCount(0)
  await all.check()
  await expect(menu.locator('input:checked')).toHaveCount(39)
  const trigger = page.locator('button .w-multi-select-values')
  const summary = menu.locator('.w-multi-select-values')
  for (const row of [trigger, summary]) {
    const shown = await row.locator('img').count()
    if (info.project.name === 'desktop') expect(shown).toBe(7)
    await expect(row).toHaveText('+' + (38 - shown))
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  const firstIcon = summary.locator('button').first()
  if (info.project.name === 'desktop') {
    await firstIcon.hover()
    await expect(page.locator('.w-tooltip:popover-open')).toHaveText(
      await menu.locator('.w-checkbox-label').first().innerText(),
    )
    await firstIcon.click()
  } else {
    await firstIcon.tap()
  }
  await expect(sonatas.nth(1)).not.toBeChecked()
  await expect(all).toHaveJSProperty('indeterminate', true)
  await expect(menu.locator('input:checked')).toHaveCount(37)
  await all.check()
  await all.uncheck()
  await expect(trigger).toHaveText('合鸣套装')
  await menu.getByText('心怀明日之誓').click()
  await expect(summary.locator('img')).toHaveCount(1)
  await expect(summary).toHaveText('')
  await expect(trigger).toHaveText('心怀明日之誓')
  await firstIcon.click()
  await expect(summary.locator('img')).toHaveCount(0)
  await expect(menu.locator('input:checked')).toHaveCount(0)
  await expect(trigger).toHaveText('合鸣套装')
  await expect(list.locator('input')).toHaveCount(163)
  await page.keyboard.press('Escape')
  await expect(list.getByText('异相·咕咕河豚')).toBeVisible()
  await expect(list.getByText('沙多里斯')).toHaveCount(0)
  await page.getByText('C1', { exact: true }).first().click()
  await expect(list.locator('input')).toHaveCount(97)
  await page.getByText('0 / 97', { exact: true }).click()
  await expect(page.getByTestId('selected-echoes').locator('img')).toHaveCount(97)
  await page.getByText('C3', { exact: true }).first().click()
  await expect(list.locator('input')).toHaveCount(163)
  await expect(list.locator('input:checked')).toHaveCount(97)
})
test('map routes are isolated and use one WASM worker for the whole plan', async ({
  page,
}, info) => {
  const moduleRequests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/echo-map/') || r.url().includes('.wasm')) moduleRequests.push(r.url())
  })
  await page.goto('/')
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  await expect(page.getByTestId('toolbox-home').locator('a[href="/map"]')).toBeVisible()
  await page.getByTestId('app-nav-settings').click()
  await expect(page.getByTestId('theme-options')).toBeVisible()
  expect(moduleRequests).toEqual([])
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  const view = '1370,-2570,0'
  await page.evaluate(() =>
    localStorage.setItem(
      'wwbox-view-map',
      JSON.stringify({ state: { viewport: { center: [1370, -2570], zoom: 0 } } }),
    ),
  )
  await page.getByTestId('app-nav-echo-map').click()
  await expect(page).toHaveURL('/map')
  await expect(page.getByTestId('echo-canvas').locator('canvas').first()).toBeVisible({
    timeout: 15000,
  })
  const mobile = info.project.name === 'mobile'
  if (mobile) await page.getByTestId('map-open').click()
  await page.getByTestId('echo-list').getByText('暗鬃狼', { exact: true }).click()
  await expect(page.locator('[data-testid^="map-tab-"]')).toHaveCount(0)
  await page.getByTestId('plan-all').click()
  const routeDrawn = () => hasRouteLines(page)
  await expect.poll(routeDrawn).toBe(true)
  expect(await savedViewport(page)).toBe(view)
  await page.screenshot({ path: info.outputPath('route-on-map.png'), scale: 'css' })
  if (mobile) await page.getByTestId('map-open').click()
  await expect(page.getByTestId('map-export')).toBeVisible()
  await expect(page.getByTestId('clear-route')).toBeVisible()
  expect(moduleRequests.some((url) => url.endsWith('.wasm'))).toBeTruthy()
  expect([...workers].filter((url) => url.includes('route.worker'))).toHaveLength(1)
  const preferences = await page.context().newPage()
  await preferences.goto('/settings')
  for (const [locale, name] of [
    ['en', 'Havoc Dreadmane'],
    ['ja', '闇鬣狼'],
    ['zh-CN', '暗鬃狼'],
  ] as const) {
    await preferences.evaluate((l) => localStorage.setItem('wwbox-language', l), locale)
    await expect(page.getByTestId('clear-route')).toBeVisible()
    await expect.poll(routeDrawn).toBe(true)
    await expect(page.getByText(name, { exact: false }).first()).toBeVisible()
  }
  await preferences.close()
  expect(workers.filter((url) => url.includes('route.worker'))).toHaveLength(1)
  await page.getByText('C1', { exact: true }).first().click()
  await expect(page.getByTestId('map-export')).toBeVisible()
  await page.getByTestId('clear-route').click()
  await expect.poll(routeDrawn).toBe(false)
  await expect(page.getByTestId('plan-all')).toBeEnabled()
  await expect(page.getByTestId('selected-echoes').locator('img')).toHaveCount(1)
  const worker = page.workers().find((w) => w.url().includes('route.worker'))!
  const closed = worker.waitForEvent('close')
  await page.getByTestId('app-nav-home').click()
  await closed
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
})

test('the full export pipeline renders a JPEG from the selected echoes', async ({ page }, info) => {
  await page.route(tilePattern, (route) =>
    route.fulfill({
      body: tile,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  const target = points.echoLocations.find(
    (p) => p.stateId === 8 && p.levelId === null && p.members.some((m) => m.echoId === '390077033'),
  )!
  await page.route(pointsUrl, (route) =>
    route.fulfill({ json: { ...points, echoLocations: [target] } }),
  )
  await page.goto(mapLink({ stateId: 8, echoes: ['390077033'] }))
  if (info.project.name === 'mobile') await page.getByTestId('map-open').click()
  await page.getByTestId('map-export').click()
  const preview = page.getByTestId('route-preview')
  await expect(preview).toBeVisible({ timeout: 15000 })
  const image = await preview.evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const blob = await (await fetch(img.src)).blob()
    return { type: blob.type, width: img.naturalWidth, height: img.naturalHeight }
  })
  expect(image.type).toBe('image/jpeg')
  expect(image.width).toBeGreaterThan(0)
  expect(image.height).toBeGreaterThan(0)
})

test('export can retry a failed render in the open dialog', async ({ page }, info) => {
  const id = (key: string) => page.getByTestId(key)
  const planners: string[] = []
  page.on('worker', (worker) => {
    if (worker.url().includes('route.worker')) planners.push(worker.url())
  })
  await page.route('**/export/image-export.ts*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
 let calls=0
 export async function exportRouteImages({routePlan}){
   if(!calls++)throw new Error('Temporary image failure')
   if(routePlan.totalPoints !== ${wolfTotal}) throw new Error('Incomplete route')
   const image=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve,'image/jpeg'))
   return [image]
 }`,
    }),
  )
  await page.goto('/map')
  await id('echo-canvas').waitFor()
  if (await id('map-open').isVisible()) await id('map-open').click()
  await id('echo-list').getByText('暗鬃狼', { exact: true }).click()
  await id('plan-all').click()
  await expect(id('clear-route')).toBeAttached()
  if (info.project.name === 'mobile') await id('map-open').click()
  await id('map-export').click()
  await id('export-retry').click()
  await expect(page.locator('dialog[open] a[download]')).toHaveCount(1)
  await expect(id('route-preview')).toBeVisible()
  await expect(id('export-next')).toHaveCount(0)
  await expect(id('export-previous')).toHaveCount(0)
  await expect(page.locator('dialog[open] [data-selected]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(id('clear-route')).toBeVisible()
  expect(planners).toHaveLength(1)
})

test('direct export plans privately, pages through images and invalidates them on selection change', async ({
  page,
}, info) => {
  const id = (key: string) => page.getByTestId(key)
  await page.route('**/export/image-export.ts*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
 export async function exportRouteImages({ routePlan, echoIds }){
   if(echoIds.length===1 && routePlan.totalPoints !== ${wolfTotal}) throw new Error('Incomplete route')
   const canvas=document.createElement('canvas')
   canvas.width=2400
   canvas.height=2400
   const first=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
   canvas.width=1200
   const second=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
   return [first, second]
 }`,
    }),
  )
  await page.goto(mapLink({ echoes: ['390077033'] }))
  if (info.project.name === 'mobile') await id('map-open').click()
  await id('map-export').click()
  const preview = id('route-preview')
  const download = page.locator('dialog[open] a[download]')
  await expect(preview).toBeVisible({ timeout: 15000 })
  const first = await preview.getAttribute('src')
  const name = await download.getAttribute('download')
  expect(name).toMatch(/^声骸路线-总览-\d{8}-\d{6}Z-1\.jpg$/)
  const timestamp = name!.slice('声骸路线-总览-'.length, -'-1.jpg'.length)
  await expect(page.locator('dialog[open]')).not.toContainText('.jpg')
  const viewport = id('preview-viewport')
  const width = () => preview.evaluate((img) => img.clientWidth)
  const fitted = await width()
  if (info.project.name === 'desktop') expect(fitted).toBeGreaterThan(1000)
  await preview.click({ position: { x: 140, y: 100 } })
  await expect(preview).toHaveJSProperty('clientWidth', 2400)
  await expect.poll(() => viewport.evaluate((area) => area.scrollLeft)).toBeGreaterThan(0)
  await viewport.click({ position: { x: 140, y: 100 } })
  await expect(preview).toHaveJSProperty('clientWidth', fitted)
  await viewport.hover({ position: { x: 160, y: 160 } })
  await page.mouse.wheel(0, -480)
  await expect.poll(width).toBeGreaterThan(fitted)
  const zoomed = await width()
  const start = await viewport.evaluate((view) => view.scrollLeft)
  expect(start).toBeGreaterThan(0)
  const bounds = (await viewport.boundingBox())!
  await page.mouse.down()
  await page.mouse.move(bounds.x + 100, bounds.y + 100, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => viewport.evaluate((view) => view.scrollLeft)).toBeGreaterThan(start)
  expect(await width()).toBe(zoomed)
  await id('preview-zoom-out').click()
  expect(await width()).toBeLessThan(zoomed)
  await id('preview-zoom-in').click()
  await expect(preview).toHaveJSProperty('clientWidth', zoomed)
  await expect(id('export-previous')).toBeDisabled()
  await id('export-next').click()
  await expect(id('export-next')).toBeDisabled()
  await expect(preview).not.toHaveAttribute('src', first!)
  await expect(preview).toHaveJSProperty('clientWidth', fitted)
  await preview.click({ position: { x: 140, y: 100 } })
  expect(await width()).toBeGreaterThanOrEqual(fitted * 2)
  await id('preview-fit').click()
  await expect(id('preview-zoom-out')).toBeDisabled()
  expect(await viewport.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  await id('preview-zoom').click()
  await expect(preview).toHaveJSProperty('clientWidth', fitted)
  await expect(download).toHaveAttribute('download', `声骸路线-总览-${timestamp}-2.jpg`)
  await expect(download).toHaveAttribute('href', (await preview.getAttribute('src'))!)
  const saved = page.waitForEvent('download')
  await download.click()
  expect((await saved).suggestedFilename()).toBe(`声骸路线-总览-${timestamp}-2.jpg`)
  await id('export-previous').click()
  await expect(download).toHaveAttribute('download', name!)
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(id('plan-all')).toBeVisible()
  await expect(id('clear-route')).toHaveCount(0)
  await id('map-export').click()
  await expect(preview).toHaveAttribute('src', first!)
  await expect(download).toHaveAttribute('download', name!)
  await page.keyboard.press('Escape')
  await id('echo-list').getByText('侏侏鸵', { exact: true }).click()
  await expect(id('selected-echoes').locator('img')).toHaveCount(2)
  await id('map-export').click()
  await expect(preview).toBeVisible({ timeout: 15000 })
  await expect(preview).not.toHaveAttribute('src', first!)
})

test('changing targets cancels planning while list filters keep it running', async ({
  page,
}, info) => {
  const id = (key: string) => page.getByTestId(key)
  await page.route('**/route/route.worker.ts*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage = () => {}' }),
  )
  await page.goto(mapLink({ echoes: ['390077033'] }))
  if (info.project.name === 'mobile') await id('map-open').click()
  const pending = page.waitForEvent('worker', (w) => w.url().includes('route.worker'))
  await id('plan-all').click()
  const worker = await pending
  const closed = worker.waitForEvent('close')
  await page.getByText('C1', { exact: true }).first().click()
  await expect(id('cancel-plan')).toBeVisible()
  await page.getByText('C1', { exact: true }).first().click()
  await expect(id('cancel-plan')).toBeVisible()
  await id('echo-list').getByText('侏侏鸵', { exact: true }).click()
  await closed
  await expect(id('plan-all')).toBeEnabled()
  await expect(id('selected-echoes').locator('img')).toHaveCount(2)
  await id('app-nav-home').click()
  await expect(id('toolbox-home')).toBeVisible()
  await id('app-nav-echo-map').click()
  await expect(id('echo-list').locator('input:checked')).toHaveCount(2)
  await expect(id('selected-echoes').locator('img')).toHaveCount(2)
  await expect(id('plan-all')).toBeEnabled()
})

test('closing direct export cancels its worker without starting a map route', async ({
  page,
}, info) => {
  const id = (key: string) => page.getByTestId(key)
  await page.route('**/route/route.worker.ts*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage = () => {}' }),
  )
  await page.goto(mapLink({ echoes: ['390077033'] }))
  if (info.project.name === 'mobile') await id('map-open').click()
  const pending = page.waitForEvent('worker', (w) => w.url().includes('route.worker'))
  await id('map-export').click()
  const worker = await pending
  await expect(id('export-progress')).toHaveAttribute('data-stage', 'planning')
  const closed = worker.waitForEvent('close')
  await page.keyboard.press('Escape')
  await closed
  await expect(id('plan-all')).toBeVisible()
  await expect(id('selected-echoes').locator('img')).toHaveCount(1)

  const mapWorker = page.waitForEvent('worker', (w) => w.url().includes('route.worker'))
  await id('plan-all').click()
  const active = await mapWorker
  await id('map-export').click()
  await expect(id('export-progress')).toHaveAttribute('data-stage', 'planning')
  await page.keyboard.press('Escape')
  await expect(id('cancel-plan')).toBeVisible()
  expect(page.workers().filter((w) => w.url().includes('route.worker'))).toEqual([active])
  const cancelled = active.waitForEvent('close')
  await id('cancel-plan').click()
  await cancelled
  await expect(id('plan-all')).toBeEnabled()
})

for (const [kind, markId, member, total, counts] of [
  ['NightmareSpawnPoint', 'mark-7001', '梦魇·审判战士', 36, [[12, 3]]],
  [
    'MonsterSettlement',
    'mark-7015',
    '爆爆飞弹犬',
    48,
    [
      [4, 8],
      [2, 8],
    ],
  ],
] as const) {
  test(`a selected ${kind} shows its daily roster separately from its teleport`, async ({
    page,
  }) => {
    const nest = points.echoLocations.find((p) => p.markId === markId)!
    const { mapX, mapY } = nest.coordinate
    await page.goto(
      mapLink({
        stateId: nest.stateId,
        echoes: [nest.members[0].echoId],
        viewport: { center: [mapX, mapY], zoom: 0 },
      }),
    )
    const canvas = page.getByTestId('echo-canvas')
    await expect(canvas.locator('canvas').first()).toBeVisible()
    const info = page.getByTestId('point-info')
    await expect(async () => {
      await canvas.click()
      await expect(info.getByText('可传送', { exact: true })).toBeVisible({ timeout: 1200 })
    }).toPass({ timeout: 9000 })
    await expect(info).not.toContainText('实际传送落点')
    await page.keyboard.press('Escape')
    const box = (await canvas.boundingBox())!
    await canvas.click({ position: { x: box.width / 2 + 40, y: box.height / 2 } })
    await expect(info).toHaveAttribute('data-settlement', kind)
    await expect(info).toContainText(member)
    await expect(info).toContainText(`每日最多刷新 ${total} 只怪物`)
    for (const [n, types] of counts) {
      await expect(info.getByText(`×${n}`, { exact: true })).toHaveCount(types)
    }
    await expect(info.locator('[data-teleport]')).toHaveCount(0)
  })
}

test('all floors show by default and other floors can be hidden for echoes', async ({
  page,
}, info) => {
  await page.route(pointsUrl, async (route) => {
    const data: MapPointLocations = await (await route.fetch()).json()
    const wolf = data.echoLocations.find((p) => p.members.some((m) => m.echoId === '390077033'))!
    data.echoLocations = ['-1/1', null, '-2/1'].map((levelId, i) => ({
      ...wolf,
      id: 'wolf-' + i,
      stateId: 8,
      levelId,
      coordinate: { mapX: 1298, mapY: -839, rawX: 44800, rawY: 83900 },
      members: [{ echoId: '390077033', count: i + 1 }],
    }))
    data.navigationPoints = data.navigationPoints.filter((p) => p.stateId !== 8)
    await route.fulfill({ json: data })
  })
  await page.goto(
    mapLink({ stateId: 8, echoes: ['390077033'], viewport: { center: [1298, -839], zoom: 0 } }),
  )
  const canvas = page.getByTestId('echo-canvas')
  await expect(canvas.locator('canvas').first()).toBeVisible()
  const options = page.getByTestId('point-option')
  await expect(async () => {
    await canvas.click()
    await expect(options).toHaveCount(3, { timeout: 1200 })
  }).toPass({ timeout: 9000 })
  await expect(page.getByTestId('point-floor')).toHaveText([
    '主地图',
    '叩天关 · 上层',
    '叩天关 · 中层',
  ])
  await expect(options.first()).toContainText('×2')
  await options.filter({ hasText: '×3' }).click()
  await expect(page.getByTestId('point-info')).toContainText('中层')
  await page.getByTestId('back-to-points').click()
  await expect(options).toHaveCount(3)
  await page.keyboard.press('Escape')
  if (info.project.name === 'mobile') await page.getByTestId('map-open').click()
  const switches = page.getByTestId('map-display-options').locator('button')
  await expect(switches).toHaveText(['仅显示可传送点', '隐藏其他楼层声骸及路线'])
  await expect(switches.first()).toBeInViewport()
  await expect(switches.first().locator('> [data-selected]')).toHaveAttribute(
    'data-selected',
    'true',
  )
  const floorSwitch = switches.last()
  await expect(floorSwitch.locator('> [data-selected]')).toHaveAttribute('data-selected', 'false')
  await floorSwitch.click()
  await expect(floorSwitch.locator('> [data-selected]')).toHaveAttribute('data-selected', 'true')
  if (info.project.name === 'mobile') await page.locator('.echo-heading [data-icon="x"]').click()
  await expect(async () => {
    await canvas.click()
    await expect(page.getByTestId('point-info')).toContainText('×2', { timeout: 1200 })
  }).toPass({ timeout: 9000 })
})

test('hidden floor routes remain marked and can be shown without replanning', async ({
  page,
}, info) => {
  const mobile = info.project.name === 'mobile'
  const echoLocations = points.echoLocations
    .filter((p) => p.stateId === 8 && p.levelId === '-3/1')
    .map((p) => ({ ...p, members: [{ echoId: '390077033', count: 1 }] }))
  const navigationPoints = points.navigationPoints.filter((p) => p.stateId !== 8)
  await page.route(pointsUrl, (route) =>
    route.fulfill({ json: { ...points, echoLocations, navigationPoints } }),
  )
  await page.route(tilePattern, (route) =>
    route.fulfill({
      body: tile,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  await page.goto(
    mapLink({
      stateId: 8,
      echoes: ['390077033'],
      hideOtherFloorEchoes: true,
      viewport: { center: [3030, -3400], zoom: 0 },
    }),
  )
  if (mobile) await page.getByTestId('map-open').click()
  await page.getByTestId('plan-all').click()
  const panel = page.getByTestId('floor-switcher')
  const floor = panel.locator('[data-floor="-3/1"]')
  const badge = floor.locator('[data-icon="route"]')
  await expect(badge).toBeVisible()
  const base = panel.locator('[data-floor="base"]')
  await expect(base).toHaveAttribute('data-selected', 'true')
  await expect.poll(() => hasRouteLines(page)).toBe(false)
  await floor.click()
  await expect.poll(() => hasRouteLines(page)).toBe(true)
  await page.mouse.move(0, 0)
  await expect(panel.locator('.w-tooltip:popover-open')).toHaveText('叩天关 · 下层')
  await base.click()
  await expect.poll(() => hasRouteLines(page)).toBe(false)
  await expect(panel.locator('[data-icon="route"]')).toHaveCount(1)
  await page.getByTestId('floor-style').click()
  await expect(badge).toBeVisible()
  if (!mobile) {
    await floor.hover()
    await expect(panel.locator('.w-tooltip:popover-open')).toHaveCount(0)
  }
  if (mobile) await page.getByTestId('map-open').click()
  await page.getByTestId('map-display-options').locator('button').last().click()
  await expect.poll(() => hasRouteLines(page)).toBe(true)
  await page.getByTestId('clear-route').click()
  await expect(badge).toHaveCount(0)
})

test('nearby points show separate details and teleport arrival coordinates', async ({
  page,
}, info) => {
  await page.route(pointsUrl, async (route) => {
    const res = await route.fetch()
    const data = await res.json()
    data.navigationPoints = ['mark-301203', 'mark-302001'].map((id) => ({
      ...data.navigationPoints.find((p: { id: string }) => p.id === id),
      stateId: 8,
      levelId: null,
      coordinate: { mapX: 1298, mapY: -839, rawX: 44800, rawY: 83900 },
      gameCoordinate: { x: 448.4532, y: 838.901, z: 10.8999 },
      teleportCoordinate:
        id === 'mark-301203'
          ? { x: 433.193, y: 830.611, z: -4.738 }
          : { x: 447.96, y: 839.12, z: 11.3 },
      mode: 'fast-travel',
    }))
    await route.fulfill({ json: data })
  })
  await page.goto(mapLink({ stateId: 8, viewport: { center: [1298, -839], zoom: 0 } }))
  const canvas = page.getByTestId('echo-canvas')
  await expect(canvas.locator('canvas').first()).toBeVisible()
  const options = page.getByTestId('point-option')
  await expect(async () => {
    await canvas.click()
    await expect(options).toHaveCount(2, { timeout: 1200 })
  }).toPass({ timeout: 9000 })
  await options.filter({ hasText: '逆境深塔' }).click()
  const details = page.getByTestId('point-details')
  await expect(details).toContainText('448, 839, 11')
  await expect(details).toContainText('实际传送落点')
  await expect(details).toContainText('433, 831, -5')
  await expect(details).not.toContainText('XYZ')
  await expect(details).not.toContainText(/\d+\.\d+/)
  await details.screenshot({ path: info.outputPath('point-detail.png'), scale: 'css' })
  await page.getByTestId('back-to-points').click()
  await options.filter({ hasText: '冥歌海墟' }).click()
  await expect(page.getByTestId('point-info')).toContainText('冥歌海墟')
  await expect(details).toContainText('可传送')
  await expect(details).not.toContainText('实际传送落点')
  await expect(details.getByText('448, 839, 11', { exact: true })).toHaveCount(1)
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.7)
  await page.mouse.wheel(0, 500)
  await expect(page.getByTestId('point-details')).toBeHidden()
})
test('compact floors keep the selected name visible without blocking the map', async ({
  page,
}, info) => {
  await page.route(tilePattern, (route) =>
    route.fulfill({
      body: tile,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  await page.goto(mapLink({ stateId: 8, viewport: { center: [3240, -3070], zoom: -1 } }))
  const panel = page.getByTestId('floor-switcher')
  const hint = panel.locator('.w-tooltip:popover-open')
  const rows = panel.locator('[data-floor-group="1"] [data-floor]')
  const toggle = page.getByTestId('floor-style')
  await expect(rows).toHaveCount(3)
  await expect(hint).toHaveCount(0)
  await rows.nth(1).click()
  await page.mouse.move(0, 0)
  await expect(hint).toHaveText('叩天关 · 中层')
  await expect(hint).toHaveCSS('pointer-events', 'none')
  await expect
    .poll(async () => {
      const row = (await rows.nth(1).boundingBox())!
      const box = (await hint.boundingBox())!
      return (
        box.x > row.x + row.width && Math.abs(box.y + box.height / 2 - row.y - row.height / 2) < 1
      )
    })
    .toBe(true)
  const box = (await hint.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(hint).toHaveText('叩天关 · 中层')
  if (info.project.name === 'desktop') {
    await rows.first().hover()
    await expect(hint).toHaveText('叩天关 · 上层')
    await page.mouse.move(0, 0)
    await expect(hint).toHaveText('叩天关 · 中层')
  }
  await toggle.click()
  await expect(hint).toHaveCount(0)
  await toggle.click()
  await expect(hint).toHaveText('叩天关 · 中层')
  await panel.locator('[data-floor="base"]').click()
  await page.mouse.move(0, 0)
  await expect(hint).toHaveCount(0)
})
test('floor groups at overview zoom keep the old selection on failure and retry in place', async ({
  page,
}, info) => {
  const id = (name: string) => page.getByTestId(name)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let fail = true
  const { source } = JSON.parse(readFileSync('data/echo-map/source/map-data.json', 'utf8'))
  const floorUrls = new Set(
    Object.entries(source.tileUrls)
      .filter(([path]) => path.startsWith('902/16/'))
      .map(([, url]) => url),
  )
  await page.route(tilePattern, async (route) => {
    if (fail && floorUrls.has(route.request().url())) {
      await gate
      return route.abort()
    }
    await route.fulfill({
      body: tile,
      contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await page.goto(mapLink({ stateId: 902, viewport: { center: [2975, -425], zoom: -3 } }))
  await expect(page.locator('[data-floor-group]')).toHaveCount(4)
  const base = page.locator('[data-floor=base]'),
    floor = page.locator('[data-floor="-1/16"]')
  for (const icon of [floor.locator('svg'), id('floor-style').locator('svg')]) {
    await expect
      .poll(() => icon.evaluate((svg) => (svg as SVGSVGElement).getBBox().width))
      .toBeGreaterThan(0)
  }
  if (info.project.name === 'desktop') {
    await floor.hover()
    await expect(page.locator('.w-tooltip:popover-open')).toHaveText('声骸藏区 · 1楼')
    await id('floor-style').hover()
    await expect(page.locator('.w-tooltip:popover-open')).toHaveText('展开楼层列表')
  }
  await id('floor-style').click()
  const floorName = floor.getByText('1楼', { exact: true })
  await expect(floorName).toBeVisible()
  if (info.project.name === 'desktop') {
    await floor.hover()
    await expect(page.locator('.w-tooltip:popover-open')).toHaveCount(0)
    await id('floor-style').hover()
    await expect(page.locator('.w-tooltip:popover-open')).toHaveText('收起楼层列表')
  }
  await expect(id('floor-switcher').getByText('金库未知区域内部', { exact: true })).toHaveCount(1)
  await expect(id('floor-switcher').getByText('声骸藏区', { exact: true })).toBeVisible()
  await floor.click()
  await expect(floor).toHaveAttribute('data-status', 'loading')
  await expect(base).toHaveAttribute('data-selected', 'true')
  await id('floor-style').click()
  await expect(floorName).toBeHidden()
  await expect(floor).toHaveAttribute('data-status', 'loading')
  await id('floor-style').click()
  release()
  await expect(floor).toHaveAttribute('data-status', 'error')
  await expect(base).toHaveAttribute('data-selected', 'true')
  fail = false
  await floor.click()
  await expect(floor).toHaveAttribute('data-selected', 'true')
  await id('scale-down').click()
  await expect(id('canvas-scale')).toHaveText('95%')
  await expect(floor).toHaveAttribute('data-selected', 'true')
  await page.reload()
  await expect(floor).toHaveAttribute('data-selected', 'true')
  await expect(floorName).toBeVisible()
  await expect(id('canvas-scale')).toHaveText('95%')
  await base.click()
  await expect(base).toHaveAttribute('data-selected', 'true')
  await id('canvas-scale').click()
  await expect(id('canvas-scale')).toHaveText('100%')
  await id('cascader-trigger').click()
  const columns = id('cascader').locator('[data-cascader-column]:visible')
  await expect(columns).toHaveCount(info.project.name === 'mobile' ? 1 : 3)
  await expect(id('cascader').locator('[data-value="maps"]')).toHaveCount(0)
  const destinations = columns.last().locator('[data-value^="@"]')
  await expect(destinations).toHaveCount(13)
  await expect(columns.last().getByText('下层金库', { exact: true })).toBeVisible()
  await expect(columns.last().getByText('金库未知区域', { exact: true })).toHaveCount(0)
  await page.screenshot({ scale: 'css', path: info.outputPath('map-controls.png') })
  const savedView = () => savedViewport(page)
  await destinations.filter({ hasText: '拉古那城' }).click()
  await expect(id('cascader')).toBeHidden()
  await expect.poll(async () => (await savedMap(page)).stateId).toBe(initialSession.stateId)
  await expect.poll(() => savedZoom(page)).toBe('-3')
  const firstView = await savedView()
  await id('cascader-trigger').click()
  await destinations.filter({ hasText: '埃弗拉德金库' }).click()
  await expect(id('cascader')).toBeHidden()
  await expect.poll(savedView).not.toBe(firstView)
  await expect.poll(() => savedZoom(page)).toBe('-3')
})
test('selected echoes navigate across regions and maps before and after planning', async ({
  page,
}, info) => {
  const id = (key: string) => page.getByTestId(key)
  const openPanel = async () => {
    if (info.project.name === 'mobile') await id('map-open').click()
  }
  const bar = id('echo-regions')
  const trigger = bar.locator('.w-select')
  const options = bar.locator('.w-select-option')
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1120, height: 720 })
  await page.goto(mapLink({ viewport: { center: [1370, -2570], zoom: 0.75 } }))
  await openPanel()
  await expect(bar).toHaveCount(0)
  await id('echo-list').getByText('暗鬃狼', { exact: true }).click()
  await expect(trigger).toHaveText('今州59')
  await trigger.click()
  await expect(options).toHaveText([
    '今州59',
    '梦州10',
    '梦枢天罗2',
    '黑海岸2',
    '拉古那11',
    '七丘7',
    '新联邦28',
  ])
  await expect(bar.locator('.w-select-popover')).toHaveAttribute('data-side', 'top')
  await page.screenshot({ path: info.outputPath('echo-regions.png'), scale: 'css' })
  await options.filter({ hasText: '梦枢天罗' }).click()
  await openPanel()
  await expect(trigger).toHaveText('梦枢天罗2')
  await expect.poll(() => savedZoom(page)).toBe('0.75')
  await expect.poll(async () => (await savedMap(page)).stateId).toBe(912)
  await id('plan-all').click()
  await expect(id('clear-route')).toBeAttached()
  await openPanel()
  await bar.locator('[data-icon="arrow-left"]').click()
  await openPanel()
  await expect(trigger).toHaveText('梦州10')
  await expect.poll(() => savedZoom(page)).toBe('0.75')
  await expect(id('clear-route')).toBeVisible()
  await trigger.click()
  await options.first().click()
  await openPanel()
  await bar.locator('[data-icon="arrow-left"]').click()
  await openPanel()
  await expect(trigger).toHaveText('新联邦28')
  await expect.poll(() => savedZoom(page)).toBe('0.75')
  await bar.locator('[data-icon="arrow-right"]').click()
  await openPanel()
  await expect(trigger).toHaveText('今州59')
  await expect.poll(() => savedZoom(page)).toBe('0.75')
  await expect(id('clear-route')).toBeVisible()
  await id('selected-echoes').locator('button').click()
  await expect(bar).toHaveCount(0)
})

test('panning into a selected Echo region updates the distribution label', async ({
  page,
}, info) => {
  const mobile = info.project.name === 'mobile'
  await page.goto(mapLink({ echoes: ['390077033'], viewport: { center: [1600, 5161], zoom: -3 } }))
  const trigger = page.getByTestId('echo-regions').locator('.w-select')
  await expect(trigger).toHaveText('声骸分布')
  const x = mobile ? 190 : 600
  await page.mouse.move(x, 530)
  await page.mouse.down()
  await page.mouse.move(x, 90, { steps: 25 })
  await page.mouse.up()
  await expect(trigger).toHaveText('今州59')
})

for (const [echo, region, zoom] of [
  ['6000242', '新联邦', '-1.5'],
  ['6000171', '时隙废都', '-7.5'],
]) {
  test(`a direct jump to ${region} keeps the current zoom and disappears on arrival`, async ({
    page,
  }, info) => {
    await page.goto(
      mapLink({ echoes: [echo], viewport: { center: [1370, -2570], zoom: Number(zoom) } }),
    )
    if (info.project.name === 'mobile') await page.getByTestId('map-open').click()
    const bar = page.getByTestId('echo-regions')
    await expect(bar.locator('button')).toHaveCount(1)
    await expect(bar).toContainText(region)
    await bar.locator('button').click()
    await expect(bar).toHaveCount(0)
    await expect.poll(() => savedZoom(page)).toBe(zoom)
    await expect(page.getByTestId('plan-all')).toBeAttached()
  })
}

test('the last echo stays in place when toggling one or all echoes', async ({ page }, info) => {
  await page.goto('/map')
  if (info.project.name === 'mobile') await page.getByTestId('map-open').click()
  const list = page.getByTestId('echo-list')
  const last = list.locator('.w-checkbox').last()
  await last.waitFor({ state: 'attached' })
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  const position = () =>
    list.evaluate((el) => ({
      height: el.clientHeight,
      content: el.scrollHeight,
      scroll: el.scrollTop,
      last:
        el.querySelector('label:last-of-type')!.getBoundingClientRect().bottom -
        el.getBoundingClientRect().top,
    }))
  const before = await position()
  const bottomGap = () =>
    last.evaluate((row) => {
      const list = row.closest('[data-testid="echo-list"]')!
      const overlay = document.querySelector('[data-testid="selected-echoes"]')?.parentElement
      const bottom = overlay?.getBoundingClientRect().top ?? list.getBoundingClientRect().bottom
      return Math.round(bottom - row.getBoundingClientRect().bottom)
    })
  await last.click()
  const button = page.getByTestId('plan-all')
  await expect(button).toBeVisible()
  const gap = await button.evaluate((el) =>
    parseFloat(getComputedStyle(el.parentElement!).paddingBottom),
  )
  await expect.poll(bottomGap).toBe(gap)
  expect(await position()).toEqual(before)
  await last.click()
  await expect(page.getByTestId('selected-echoes')).toHaveCount(0)
  expect(await position()).toEqual(before)
  const count = await list.locator('input').count()
  await page.getByText('0 / ' + count, { exact: true }).click()
  await expect(page.getByTestId('selected-echoes').locator('button')).toHaveCount(count)
  await expect.poll(bottomGap).toBe(gap)
  expect(await position()).toEqual(before)
  await page.getByText(count + ' / ' + count, { exact: true }).click()
  await expect(page.getByTestId('selected-echoes')).toHaveCount(0)
  expect(await position()).toEqual(before)
})

test('selected echoes stay removable across cost filters and panel state is restored', async ({
  page,
}, info) => {
  const id = (name: string) => page.getByTestId(name)
  await page.goto('/map')
  if (info.project.name === 'mobile') await id('map-open').click()
  const wolf = id('echo-list').getByText('暗鬃狼', { exact: true })
  const cost = page.getByText('C1', { exact: true }).first()
  await wolf.click()
  await cost.click()
  await expect(wolf).toHaveCount(0)
  const strip = id('selected-echoes').locator('button')
  await expect(strip).toHaveCount(1)
  const selectAll = page.locator('.w-checkbox').filter({ hasText: /^\d+ \/ 97$/ })
  await expect(selectAll).toHaveText('1 / 97')
  await expect(selectAll.locator('input')).toHaveJSProperty('indeterminate', false)
  await page.reload()
  await expect(strip).toHaveCount(1)
  await expect(selectAll).toHaveText('1 / 97')
  await expect(wolf).toHaveCount(0)
  await selectAll.click()
  await expect(selectAll).toHaveText('98 / 97')
  await expect(selectAll.locator('input')).toBeChecked()
  await selectAll.click()
  await expect(selectAll).toHaveText('0 / 97')
  await expect(strip).toHaveCount(0)
  await cost.click()
  await expect(wolf).toBeVisible()
  await expect(id('echo-list').locator('input:checked')).toHaveCount(0)
  await wolf.click()
  await cost.click()
  await strip.click()
  await expect(strip).toHaveCount(0)
  await expect(selectAll).toHaveText('0 / 97')
  if (info.project.name === 'mobile') {
    await page.setViewportSize({ width: 800, height: 400 })
    await expect
      .poll(async () => (await page.locator('[data-map-panel]').boundingBox())?.width)
      .toBeLessThan(420)
    await page.screenshot({ scale: 'css', path: info.outputPath('landscape.png') })
  }
})
test('the panel overlays a fixed canvas and restores its position with sharing after navigation', async ({
  page,
}, info) => {
  await page.goto(mapLink({ stateId: 8, viewport: { center: [3240, -3070], zoom: -1 } }))
  const map = page.getByTestId('echo-map')
  const canvas = page.getByTestId('echo-canvas')
  const panel = map.locator('[data-map-panel]')
  const toggle = page.getByTestId('map-panel-toggle')
  const link = page.getByTestId('share-map')
  await expect(link).toBeVisible()
  const frame = (await map.boundingBox())!
  expect(await canvas.boundingBox()).toEqual(frame)
  const share = (await link.boundingBox())!
  const region = (await page.getByTestId('cascader-trigger').boundingBox())!
  expect(share.x).toBeGreaterThan(region.x + region.width)
  await expect(map.locator('[data-icon="scan"]')).toHaveCount(0)
  if (info.project.name === 'mobile') {
    expect(region.x).toBeLessThan(frame.x + 64)
    await expect(toggle).toHaveCount(0)
    await page.getByTestId('map-open').click()
    await expect(panel).toBeInViewport()
    await expect(link).toBeHidden()
    expect(await canvas.boundingBox()).toEqual(frame)
    return
  }
  const trackSize = await canvas.evaluateHandle((element) => {
    const sizes = new Set<string>()
    const observer = new ResizeObserver(() =>
      sizes.add(element.clientWidth + 'x' + element.clientHeight),
    )
    observer.observe(element)
    return { observer, sizes }
  })
  const start = (await panel.boundingBox())!
  expect(start.x + start.width).toBeCloseTo(frame.x + frame.width)
  expect(region.x).toBeLessThan(frame.x + 24)
  const handle = page.getByTestId('map-panel-resize')
  await handle.hover()
  await page.mouse.down()
  await page.mouse.move(start.x - 48, start.y + start.height / 2)
  await page.mouse.up()
  await expect
    .poll(async () => (await panel.boundingBox())!.width)
    .toBeGreaterThan(start.width + 40)
  const resized = (await panel.boundingBox())!
  const cost = page.getByText('C1', { exact: true }).first()
  await cost.click()
  await toggle.click()
  await expect(panel).toBeHidden()
  await expect(link).toBeVisible()
  expect(await canvas.boundingBox()).toEqual(frame)
  await expect(toggle).toBeInViewport()
  await toggle.click()
  await expect(cost).toHaveAttribute('data-selected', 'true')
  await expect.poll(async () => (await panel.boundingBox())!.x).toBeCloseTo(resized.x)
  expect(
    await trackSize.evaluate(({ observer, sizes }) => {
      observer.disconnect()
      return sizes.size
    }),
  ).toBe(1)
  expect(await savedViewport(page)).toBe('3240,-3070,-1')
  await page.screenshot({ path: info.outputPath('right-panel.png'), scale: 'css' })
  await toggle.click()
  await expect(panel).toBeHidden()
  await page.reload()
  await expect(toggle).toHaveAttribute('data-collapsed', 'true')
  await expect(panel).toBeHidden()
  await toggle.click()
  await expect(panel).toBeInViewport()
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeCloseTo(resized.width)
})

test('an active plan survives tab navigation and reload until explicitly cleared', async ({
  page,
  isMobile,
}) => {
  const id = (key: string) => page.getByTestId(key)
  await page.goto(mapLink({ echoes: ['390077033'] }))
  if (isMobile) await id('map-open').click()
  await id('plan-all').click()
  await expect(id('clear-route')).toBeAttached()
  await id('app-nav-home').click()
  await id('app-nav-echo-map').click()
  await expect(id('clear-route')).toBeAttached()
  await page.reload()
  await expect(id('clear-route')).toBeAttached()
  if (isMobile) await id('map-open').click()
  await id('clear-route').click()
  await page.reload()
  await expect(id('plan-all')).toBeVisible()
})
