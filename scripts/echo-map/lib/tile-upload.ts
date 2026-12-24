import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { PNG } from 'pngjs'
import { z } from 'zod'
import { projectPath, writeJson } from './files.ts'
import { gameIconUrlSchema, mapTileUrlSchema } from '#src/features/echo-map/domain/schema.ts'

const kuroImageUrlSchema = z.union([gameIconUrlSchema, mapTileUrlSchema])

export async function readUploadCredentials(
  path = projectPath('.env'),
): Promise<{ token: string; devcode: string }> {
  let env: ReturnType<typeof parseEnv>
  try {
    env = parseEnv(await readFile(path, 'utf8'))
  } catch {
    throw new Error('Cannot read upload credentials from .env')
  }
  const token = env.KURO_TOKEN?.trim()
  const devcode = env.KURO_DEVCODE?.trim()
  if (!token || !devcode) throw new Error('Missing KURO_TOKEN or KURO_DEVCODE in .env')
  return { token, devcode }
}

export const UPLOAD_ENDPOINT = 'https://api.kurobbs.com/forum/uploadForumImgForH5'
export function parseUploadImageUrl(body: unknown): string {
  const response = z
    .object({ code: z.union([z.number(), z.string()]), data: z.unknown() })
    .parse(body)
  if (!['0', '200'].includes(String(response.code)))
    throw new Error(`Upload failed (code ${String(response.code).slice(0, 20)}), check credentials`)
  const urls = new Set<string>()
  function visit(value: unknown, depth: number): void {
    if (depth > 8) return
    if (typeof value === 'string') {
      const parsed = kuroImageUrlSchema.safeParse(value)
      if (parsed.success) urls.add(parsed.data)
    } else if (Array.isArray(value)) value.forEach((item) => visit(item, depth + 1))
    else if (value && typeof value === 'object')
      Object.values(value).forEach((item) => visit(item, depth + 1))
  }
  visit(response.data, 0)
  if (urls.size !== 1) throw new Error('Expected one CDN URL in upload response')
  return [...urls][0] ?? ''
}
export async function verifyUploadedTile(
  url: string,
  expected: Buffer,
  request: typeof fetch = fetch,
): Promise<void> {
  kuroImageUrlSchema.parse(url)
  const response = await request(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
    headers: { Origin: 'https://ww.songe.li' },
  })
  if (!response.ok) throw new Error(`Cannot load uploaded image (HTTP ${response.status})`)
  if (response.headers.get('access-control-allow-origin') !== '*')
    throw new Error('Uploaded image lacks anonymous CORS support')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > 16 * 1024 * 1024) throw new Error('Uploaded image response too large')
  if (url.endsWith('.webp')) {
    if (response.headers.get('content-type') !== 'image/webp' || !bytes.equals(expected))
      throw new Error('Uploaded WebP format or content changed')
    return
  }
  const actual = PNG.sync.read(bytes),
    original = PNG.sync.read(expected)
  if (
    actual.width !== original.width ||
    actual.height !== original.height ||
    !actual.data.equals(original.data)
  )
    throw new Error('Uploaded image dimensions or pixels changed')
}
export async function uploadImage(
  bytes: Buffer,
  format: 'png' | 'webp',
  credentials: { token: string; devcode: string },
  cache: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (format === 'png') PNG.sync.read(bytes)
  const urlSchema = format === 'webp' ? mapTileUrlSchema : gameIconUrlSchema
  const hash = createHash('sha256').update(bytes).digest('hex')
  await mkdir(cache, { recursive: true })
  const path = join(cache, `${hash}.json`)
  let url: string | undefined
  try {
    url = urlSchema.parse(JSON.parse(await readFile(path, 'utf8')).url)
  } catch {
    /* Not uploaded yet. */
  }
  if (!url) {
    const form = new FormData()
    form.append(
      'files',
      new File([new Uint8Array(bytes)], `image-${hash}.${format}`, { type: `image/${format}` }),
    )
    let response: Response
    try {
      response = await request(UPLOAD_ENDPOINT, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
        headers: {
          accept: 'application/json, text/plain, */*',
          source: 'h5',
          state_id: '8',
          wiki_type: '10',
          token: credentials.token,
          devcode: credentials.devcode,
          Referer: 'https://www.kurobbs.com/',
          Origin: 'https://www.kurobbs.com',
        },
        body: form,
      })
    } catch {
      throw new Error('Upload connection failed or timed out')
    }
    if (!response.ok) throw new Error(`Upload failed (HTTP ${response.status})`)
    url = urlSchema.parse(parseUploadImageUrl(await response.json()))
    await writeJson(path, { url })
  }
  await verifyUploadedTile(url, bytes, request)
  return url
}
