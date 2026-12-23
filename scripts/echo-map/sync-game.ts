import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { projectPath, writeJson } from './lib/files.ts'
import { imageRoot, publishedImage } from './lib/images.ts'
import { gameRevision } from './lib/game-source.ts'
import { offline, readGameTable, recordInput } from './lib/local-resources.ts'
import type { EchoDefinition, SonataEffect } from '#src/features/echo-map/domain/types.ts'

// Input is the plaintext BinData/Textmaps snapshot and the PNG export of the game UI.
import { textureRoot, textureRevision } from './lib/game-source.ts'
const input = process.argv[2]
const cache = input ?? projectPath('artifacts', 'map-text', gameRevision)
const pngRoot = process.argv[3] ?? process.env.WUWA_MAP_TEXTURES ?? join(cache, textureRevision)
async function download(file: string, url: string) {
  if (existsSync(file)) return
  if (offline) throw Error('Missing local texture: ' + file)
  const response = await fetch(url)
  if (!response.ok) throw Error('Game resource HTTP ' + response.status + ': ' + url)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, new Uint8Array(await response.arrayBuffer()))
}
async function table<T>(name: string, path: string) {
  return readGameTable<T>(name, path, input)
}
type Monster = {
  MonsterId: number
  ParentMonsterId: number
  PhantomType: number
  Rarity: number
  MonsterName: string
  Icon: string
  FetterGroup: number[]
}
type Group = { Id: number; SortId: number; FetterGroupName: string; AimModelElementPath: string }
const [items, groups, rarities, strings] = await Promise.all([
  table<Monster>('bin-phantomitem', 'BinData/phantom/phantomitem.json'),
  table<Group>('bin-phantomfettergroup', 'BinData/phantom/phantomfettergroup.json'),
  table<{ Rare: number; Cost: number }>('bin-phantomrarity', 'BinData/phantom/phantomrarity.json'),
  table<{ Id: string; Content: string }>(
    'zh-Hans-multi_text',
    'Textmaps/zh-Hans/multi_text/MultiText.json',
  ),
])
const names = new Map(strings.map((row) => [row.Id, row.Content]))
const costs = new Map(rarities.map((r) => [r.Rare, r.Cost]))
const monsters = new Map<number, Monster>()
for (const row of items) {
  if (row.PhantomType !== 1) continue
  const other = monsters.get(row.MonsterId)
  if (
    other &&
    (other.MonsterName !== row.MonsterName ||
      other.ParentMonsterId !== row.ParentMonsterId ||
      other.Icon !== row.Icon ||
      other.Rarity !== row.Rarity ||
      other.FetterGroup.join() !== row.FetterGroup.join())
  )
    throw Error('Inconsistent Echo variants ' + row.MonsterId)
  monsters.set(row.MonsterId, row)
}
const textures = new Map<string, string>()
function entry(kind: 'echo' | 'sonata', key: number, textId: string, texture: string) {
  const name = names.get(textId)?.trim()
  if (!name) throw Error('Missing game name ' + textId)
  const path = texture.split('.')[0].replace(/^\/Game\/Aki\/UI\//, '') + '.png'
  const iconUrl = 'echo-map/icons/' + kind + '/' + key + '.webp'
  const sourceUrl = textureRoot + path
  textures.set(iconUrl, path)
  return { id: String(key), name, textId, iconUrl, sourceUrl }
}
const echoes: EchoDefinition[] = [...monsters.values()]
  .map((row): EchoDefinition => {
    const id = row.MonsterId
    const cost = costs.get(row.Rarity)
    if (cost !== 1 && cost !== 3 && cost !== 4) throw Error('Invalid Echo cost ' + id)
    const [first, ...rest] = row.FetterGroup.map(String)
    if (!first) throw Error('Missing Sonata ' + id)
    return {
      ...entry('echo', id, row.MonsterName, row.Icon),
      cost,
      ...(row.ParentMonsterId ? { parentId: String(row.ParentMonsterId) } : {}),
      sonataIds: [first, ...rest],
    }
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
const selected = new Set(echoes.flatMap((e) => e.sonataIds))
const sonatas: SonataEffect[] = groups
  .sort((a, b) => b.SortId - a.SortId || b.Id - a.Id)
  .map((g) => {
    const members = echoes.filter((e) => e.sonataIds.includes(String(g.Id)))
    const ids = (cost: number) =>
      members
        .filter((e) => e.cost === cost)
        .map((e) => e.id)
        .sort()
    return {
      ...entry('sonata', g.Id, g.FetterGroupName, g.AimModelElementPath),
      c1EchoIds: ids(1),
      c3EchoIds: ids(3),
      c4EchoIds: ids(4),
    }
  })
for (const id of selected)
  if (!sonatas.some((s) => s.id === id)) throw Error('Unknown FetterGroup ' + id)
const ffmpeg = promisify(execFile)
const files = [...new Set(textures.values())]
if (!process.argv[3]) {
  const inputs = files.values()
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (const path of inputs) await download(join(pngRoot, path), textureRoot + path)
    }),
  )
}
const jobs = textures.entries()
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (const [url, path] of jobs) {
      const file = join(pngRoot, path)
      recordInput('texture', path, file, textureRoot + path)
      const output = join(imageRoot, url)
      await mkdir(dirname(output), { recursive: true })
      await ffmpeg('ffmpeg', [
        '-nostdin',
        '-loglevel',
        'error',
        '-y',
        '-i',
        file,
        '-frames:v',
        '1',
        '-c:v',
        'libwebp',
        '-lossless',
        '1',
        output,
      ])
    }
  }),
)
for (const item of [...echoes, ...sonatas]) item.iconUrl = await publishedImage(item.iconUrl)
const source = { gameFetchedAt: new Date().toISOString(), gameRevision, textureRevision }
await writeJson(projectPath('data', 'generated', 'catalog-data.json'), {
  source,
  echoes,
  sonatas,
})
console.log(
  'Game catalog:',
  echoes.length,
  'Echoes,',
  sonatas.length,
  'Sonatas,',
  textures.size,
  'icons',
)
