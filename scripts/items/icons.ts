import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { encodeIcon } from '../echo-map/lib/encode-icon.ts'
import { imageHash, imageRoot, assets, saveImages } from '../echo-map/lib/images.ts'
import { offline, tableCache } from '../echo-map/lib/local-resources.ts'
import { projectPath, readJson, writeJson } from '../echo-map/lib/files.ts'
import { readUploadCredentials, uploadImage } from '../echo-map/lib/tile-upload.ts'

type IconCatalog = {
  iconBaseUrl: string
  items: Record<string, { icon: string | null }>
}
type Echo = { id: string; sourceUrl: string; iconUrl: string }
const mapPath = projectPath('data', 'source', 'catalog-data.json')

export function echoTextures(echoes: Echo[]) {
  return new Map(
    echoes.map(({ id, sourceUrl }) => [
      sourceUrl.slice(sourceUrl.indexOf('/UIResources/') + 1),
      'echo-map/icons/echo/' + id + '.webp',
    ]),
  )
}

export function iconKey(path: string, echoes: Map<string, string>) {
  return echoes.get(path) ?? 'item-icons/' + path.replace(/\.png$/, '.webp')
}

export async function readItemIcons() {
  const { echoes } = await readJson<{ echoes: Echo[] }>(mapPath)
  const keys = echoTextures(echoes)
  return (path: string | null) => (path ? (assets[iconKey(path, keys)]?.url ?? null) : null)
}

async function sourceFile(root: string, baseUrl: string, path: string) {
  const file = join(root, path)
  if (existsSync(file)) return file
  if (offline) throw Error('Missing local item icon: ' + file)
  const response = await fetch(baseUrl + path)
  if (response.status === 404) return null
  if (!response.ok) throw Error('Item icon HTTP ' + response.status + ': ' + path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, new Uint8Array(await response.arrayBuffer()))
  return file
}

export async function prepareIcons(catalog: IconCatalog) {
  const map = await readJson<{ echoes: Echo[] }>(mapPath)
  const { echoes } = map
  const echoKeys = echoTextures(echoes)
  const root = join(
    tableCache,
    new URL(catalog.iconBaseUrl).pathname.split('/').filter(Boolean).at(-1)!,
  )
  const paths = [
    ...new Set(Object.values(catalog.items).flatMap((i) => (i.icon ? [i.icon] : []))),
  ].sort()
  const jobs = paths.values()
  const textures = new Map<string, string>()
  const inputs = new Map<string, Promise<Buffer>>()
  const files = new Map<string, Buffer>()
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (const path of jobs) {
        const file = await sourceFile(root, catalog.iconBaseUrl, path)
        if (!file) {
          console.warn('Missing icon source:', path)
          continue
        }
        const echo = echoKeys.get(path)
        const kind = echo ? 'echo' : 'item'
        const input = kind + ':' + imageHash(await readFile(file))
        let task = inputs.get(input)
        if (!task) {
          task = encodeIcon(file, kind)
          inputs.set(input, task)
        }
        const bytes = await task
        const hash = imageHash(bytes)
        textures.set(path, hash)
        files.set(hash, bytes)
      }
    }),
  )
  console.log('Prepared', textures.size, 'icon paths,', files.size, 'unique WebPs.')
  return { textures, files, echoKeys, map }
}

export async function publishWebps(files: Map<string, Buffer>) {
  const urls = new Map(
    Object.values(assets)
      .filter((a) => a.url.endsWith('.webp'))
      .map((a) => [a.sha256, a.url]),
  )
  const pending = [...files].filter(([hash]) => !urls.has(hash))
  if (pending.length) {
    const credentials = await readUploadCredentials()
    const cache = projectPath('artifacts', 'map-tile-upload')
    const jobs = pending.values()
    let completed = 0
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        for (const [hash, bytes] of jobs) {
          const url = await uploadImage(bytes, 'webp', credentials, cache)
          urls.set(hash, url)
          if (++completed % 50 === 0) console.log('Verified', completed, '/', pending.length)
        }
      }),
    )
  }
  return urls
}

async function saveIcon(key: string, bytes: Buffer, url: string) {
  const file = join(imageRoot, key)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, bytes)
  assets[key] = { sha256: imageHash(bytes), url }
}

export async function publishItemIcons(catalog: IconCatalog) {
  const prepared = await prepareIcons(catalog)
  const urls = await publishWebps(prepared.files)
  await saveItemIcons(prepared, urls)
}

export async function saveItemIcons(
  { textures, files, echoKeys, map }: Awaited<ReturnType<typeof prepareIcons>>,
  urls: Map<string, string>,
) {
  for (const [path, hash] of textures) {
    await saveIcon(iconKey(path, echoKeys), files.get(hash)!, urls.get(hash)!)
  }
  for (const echo of map.echoes) {
    echo.iconUrl = assets['echo-map/icons/echo/' + echo.id + '.webp'].url
  }
  await saveImages()
  await writeJson(mapPath, map, { skipUnchanged: true })
}
