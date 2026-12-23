import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { projectPath, readJson, writeJson } from '../files.ts'
import { imageRoot, publishedImage } from '../images.ts'
import { extractMarkerAtlas } from './marker-atlas.ts'
import { offline, recordInput } from '../local-resources.ts'

const revision = '5103f4aac5af87fd6bee08077cf4442a9c2c1a20'
const root =
  'https://raw.githubusercontent.com/555me/Wuthering-Waves-GameAssets/' + revision + '/UI/'
const ffmpeg = promisify(execFile)

const cache = join('artifacts', 'marker-sprites', revision)

async function standaloneMarker(id: string, texture: string) {
  const file = join(cache, id + '.png')
  const url = root + texture.split('.')[0].replace(/^\/Game\/Aki\/UI\//, '') + '.png'
  if (!existsSync(file)) {
    if (offline) return
    const response = await fetch(url)
    if (response.status === 404) return
    if (!response.ok) throw Error('Marker texture HTTP ' + response.status + ' ' + url)
    await writeFile(file, new Uint8Array(await response.arrayBuffer()))
  }
  return { kind: 'marker', input: file, file, url }
}

export function supplementalMarker(
  id: string,
  iconUrl: string,
  directory = projectPath('data', 'supplemental', 'markers'),
) {
  const file = join(directory, id + '.png')
  if (existsSync(file)) return { kind: 'manual-marker', input: file, file, url: iconUrl }
}

export async function exportMarkerIcons(marks: { icon?: string; texture: string }[]) {
  const dir = join(imageRoot, 'echo-map', 'icons', 'navigation')
  await Promise.all([mkdir(cache, { recursive: true }), mkdir(dir, { recursive: true })])
  const sprites = new Map(marks.map((m) => [m.icon, m]))
  const atlas = await extractMarkerAtlas(new Set(sprites.keys()))
  const published = offline
    ? await readJson<Record<string, string>>(
        projectPath('data', 'generated', 'marker-sources.json'),
      )
    : {}
  const sources: Record<string, string> = {}
  const icons = new Map<string, string>()
  const jobs = sprites.entries()
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (const [id, m] of jobs) {
        if (!id || !/^\w+$/.test(id)) throw Error('Invalid marker texture ' + m.texture)
        const iconUrl = 'echo-map/icons/navigation/' + id + '.webp'
        const tile = atlas.get(id)
        const sprite = tile
          ? { kind: 'marker-atlas', ...tile }
          : ((await standaloneMarker(id, m.texture)) ?? supplementalMarker(id, iconUrl))
        if (!sprite) {
          if (published[id]) throw Error('Missing previously published marker sprite: ' + id)
          recordInput('missing-marker', id, join(cache, id + '.png'), m.texture)
          console.warn('Missing marker sprite, using label:', id)
          icons.set(id, '')
          continue
        }
        sources[id] = sprite.url
        recordInput(sprite.kind, id, sprite.file, sprite.url)
        const path = join(dir, id + '.webp')
        await ffmpeg('ffmpeg', [
          '-nostdin',
          '-loglevel',
          'error',
          '-y',
          '-i',
          sprite.input,
          '-vf',
          'scale=128:128:force_original_aspect_ratio=decrease',
          '-frames:v',
          '1',
          '-c:v',
          'libwebp',
          '-lossless',
          '1',
          path,
        ])
        icons.set(id, iconUrl)
      }
    }),
  )
  await writeJson(
    projectPath('data', 'generated', 'marker-sources.json'),
    Object.fromEntries(Object.entries(sources).sort(([a], [b]) => a.localeCompare(b, 'en'))),
    { compact: true },
  )
  for (const [id, key] of icons) if (key) icons.set(id, await publishedImage(key))
  return icons
}
