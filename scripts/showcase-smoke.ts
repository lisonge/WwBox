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
  await page.goto(`http://127.0.0.1:${port}/achievement?showcase=1`)
  await page.getByTestId('capture-open').click()
  await expect(page.locator('#game-path')).toBeEditable()
  await expect(page.getByTestId('capture-start')).toBeEnabled()
  await page.reload()
  await page.getByTestId('capture-open').click()
  await expect(page.getByTestId('game-channel')).toHaveText('WeGame')
  await expect(page.getByTestId('capture-hint')).toHaveCount(0)
  await page.goto(`http://127.0.0.1:${port}/quest?showcase=1`)
  await page.getByTestId('capture-open').click()
  await page.getByTestId('quest-capture-start').click()
  await expect(page.getByTestId('quest-account')).toContainText('123456789')
  assert.deepEqual(errors, [])
  console.log('Standalone showcase home, achievement dialog, reload and simulated quest capture passed.')
} finally {
  await browser.close()
  await new Promise<void>((resolve) => server.close(() => resolve()))
}
