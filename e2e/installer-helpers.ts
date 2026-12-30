import type { Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

export const installerBytes = Buffer.from('MZ-test-installer')

function entry(path: string, content: Buffer) {
  const block = Buffer.alloc(512 + Math.ceil(content.length / 512) * 512)
  block.write(path)
  block.write(content.length.toString(8).padStart(11, '0'), 124)
  block.fill(32, 148, 156)
  block.write('0', 156)
  block.write('ustar', 257)
  const checksum = block.subarray(0, 512).reduce((sum, value) => sum + value, 0)
  block.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148)
  content.copy(block, 512)
  return block
}

export async function mockInstaller(page: Page, path = 'package/dist/setup.exe') {
  const version = '1.2.3'
  const body = gzipSync(
    Buffer.concat([
      entry('package/package.json', Buffer.from('{}')),
      entry(path, installerBytes),
      Buffer.alloc(1024),
    ]),
  )
  const integrity = 'sha512-' + createHash('sha512').update(body).digest('base64')
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const requests: string[] = []
  await page.route('**/wwbox-setup/**', (route) => {
    const url = new URL(route.request().url())
    requests.push(url.href)
    const tarball = `${url.origin}/wwbox-setup/-/wwbox-setup-${version}.tgz`
    if (url.href === tarball) return route.fulfill({ headers, body })
    if (url.pathname !== '/wwbox-setup/latest') return route.abort()
    return route.fulfill({
      headers,
      json: {
        name: 'wwbox-setup',
        version,
        updateManifest: { schemaVersion: 2, version, installer: 'nsis' },
        dist: { tarball, integrity },
      },
    })
  })
  return requests
}
