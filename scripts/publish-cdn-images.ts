import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { imagePath, type ImageFolder } from '#src/lib/image-path.ts'
import links from '#src/data/image-links.json' with { type: 'json' }
import roles from '#src/data/roles.json' with { type: 'json' }
import type { ItemCatalog } from './items/collect.ts'
import { mapTileOverrides } from '#src/features/echo-map/data/official-asset-urls.ts'
import { readMapDataset } from './echo-map/lib/map-data.ts'
import { assets, imageHash, imageRoot } from './echo-map/lib/images.ts'
import { projectPath, writeJson } from './echo-map/lib/files.ts'
import { fetchBytes } from './echo-map/lib/http.ts'
import { officialTilePaths } from './echo-map/lib/map/tiles.ts'

const map = await readMapDataset()
const cache = projectPath('artifacts', 'cdn-images')
const files = new Map<string, string>()
function include(url: string, folder: ImageFolder) {
  files.set(imagePath(url, folder), url)
}
for (const url of Object.values(links)) include(url, 'images')
for (const role of Object.values(roles.roles)) include(role.avatarUrl, 'icons')
const itemCatalog: ItemCatalog = JSON.parse(
  await readFile(new URL('../data/item-catalog.json', import.meta.url), 'utf8'),
)
for (const item of Object.values(itemCatalog.items))
  if (item.iconUrl) include(item.iconUrl, 'icons')
for (const row of [...map.echoes, ...map.sonatas, ...map.navigationPoints])
  if (row.iconUrl) include(row.iconUrl, 'icons')
for (const path of officialTilePaths(map.states)) include(map.source.tileUrls[path], 'tiles')
for (const { url } of Object.values(mapTileOverrides)) include(url, 'tiles')

const icons = new Map(
  Object.entries(assets)
    .filter(([file]) => file.startsWith('echo-map/icons/') || file.startsWith('item-icons/'))
    .map(([file, item]) => [item.url, { file, sha256: item.sha256 }]),
)
const pending = files.entries()
let size = 0
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (const [path, url] of pending) {
      const target = join(cache, path)
      let bytes: Buffer
      if (path.startsWith('icons/')) {
        const icon = icons.get(url)
        if (!icon) throw Error('Missing icon: ' + url)
        const local = await readFile(join(imageRoot, icon.file))
        if (imageHash(local) !== icon.sha256) throw Error('Unpublished icon: ' + icon.file)
        bytes = local
      } else
        bytes = existsSync(target) ? await readFile(target) : Buffer.from(await fetchBytes(url))
      const valid = path.endsWith('.webp')
        ? bytes.toString('ascii', 8, 12) === 'WEBP'
        : bytes.toString('ascii', 1, 4) === 'PNG'
      if (!valid) throw Error('Invalid image: ' + url)
      if (!existsSync(target) || path.startsWith('icons/')) {
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, bytes)
      }
      size += bytes.length
    }
  }),
)
const paths = [...files.keys()].sort()
console.log('Image snapshot:', paths.length, 'files,', size, 'bytes')
if (process.argv.includes('--prepare-only')) process.exit(0)

function git(args: string[], input?: string) {
  return execFileSync('git', args, { input, encoding: 'utf8' }).trim()
}
// Only these three trees are published. The working tree and main index stay untouched.
const blobs = git(
  ['hash-object', '-w', '--no-filters', '--stdin-paths'],
  paths.map((path) => join(cache, path)).join('\n') + '\n',
).split(/\r?\n/)
const folders = new Map<string, string[]>()
for (const [i, path] of paths.entries()) {
  const [folder, name] = path.split('/')
  if (!folders.has(folder)) folders.set(folder, [])
  folders.get(folder)!.push(`100644 blob ${blobs[i]}\t${name}`)
}
function tree(entries: string[]) {
  return git(['mktree'], entries.join('\n') + '\n')
}
const root = tree(
  [...folders].map(([folder, entries]) => `040000 tree ${tree(entries)}\t${folder}`),
)
const ref = 'refs/heads/images'
if (git(['branch', '--show-current']) === 'images')
  throw Error('Publish from the application branch')
const previous = git(['ls-remote', '--heads', 'origin', ref]).split(/\s/)[0]
if (previous) git(['fetch', '--no-tags', 'origin', ref])
const unchanged = previous && git(['show', '-s', '--format=%T%P', previous]) === root
const revision = unchanged
  ? previous
  : git(['commit-tree', root, '-m', 'Publish WwBox image snapshot'])
if (!unchanged)
  git([
    'push',
    '--no-follow-tags',
    `--force-with-lease=${ref}:${previous}`,
    'origin',
    `${revision}:${ref}`,
  ])
git(['update-ref', ref, revision])
await writeJson(
  projectPath('src', 'data', 'image-revision.json'),
  { revision },
  { skipUnchanged: true },
)
console.log('Published images:', revision)
