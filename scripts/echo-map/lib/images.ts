import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { projectPath, readJson, writeJson } from './files.ts'

export const imageRoot = projectPath('local-assets', 'images')
const manifest = projectPath('data', 'generated', 'image-assets.json')
type ImageAsset = { sha256: string; url: string }
export const assets: Record<string, ImageAsset> = existsSync(manifest)
  ? await readJson(manifest)
  : {}

export function imageHash(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function saveImages() {
  await writeJson(
    manifest,
    Object.fromEntries(Object.entries(assets).sort(([a], [b]) => a.localeCompare(b, 'en'))),
    { skipUnchanged: true },
  )
}

export async function publishedImage(key: string) {
  const entry = assets[key]
  if (!entry || entry.sha256 !== imageHash(await readFile(join(imageRoot, key)))) {
    throw Error('Unpublished image ' + key + '. Run pnpm map:images and repeat generation.')
  }
  return entry.url
}
