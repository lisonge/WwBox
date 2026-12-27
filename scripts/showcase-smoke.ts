import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { chromium, expect } from '@playwright/test'
const directory = resolve(import.meta.dirname, '../dist')
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url!, 'http://localhost').pathname
  const path = resolve(directory, '.' + pathname)
  if (path !== directory && !path.startsWith(directory + sep)) {
    response.writeHead(403).end()
    return
  }
  try {
    response.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream')
    response.end(await readFile(path))
  } catch {
    response.setHeader('Content-Type', 'text/html')
    response.end(await readFile(resolve(directory, 'index.html')))
  }
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as { port: number }).port
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ locale: 'zh-CN' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://127.0.0.1:${port}/`)
  await expect(page.getByTestId('toolbox-home')).toBeVisible()
  await page.goto(`http://127.0.0.1:${port}/achievement/export?showcase=1`)
  await expect(page.getByTestId('showcase-notice')).toBeVisible()
  await expect(page.locator('#game-path')).toBeEditable()
  await page.getByTestId('开始采集').click()
  await page.getByTestId('sdk-prepare').click()
  await page.getByTestId('sdk-dialog').getByText('知道了', { exact: true }).click()
  await expect(page.getByText('UID 123456789', { exact: true })).toBeVisible({ timeout: 10000 })
  await page.goto(`http://127.0.0.1:${port}/achievement/export/?showcase=1`)
  await expect(page.getByTestId('showcase-notice')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('showcase-notice')).toBeVisible()
  assert.deepEqual(errors, [])
  console.log('Standalone showcase home, export route, reload and simulated capture passed.')
} finally {
  await browser.close()
  await new Promise<void>((resolve) => server.close(() => resolve()))
}
