import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PNG } from 'pngjs'
import bindings from '#root/data/echo-map/supplemental/marker-atlas.json' with { type: 'json' }
import { writeJson } from '../files.ts'
import { textureRevision, textureRoot } from '../game-source.ts'
import { offline, tableCache } from '../local-resources.ts'

const size = 128
const gutter = 4
const stride = size + gutter

// WorldMapIcon mixes top- and bottom-aligned columns on partially filled pages.
function origins(length: number) {
  const starts = new Set<number>()
  for (let offset = gutter; offset + size + gutter <= length; offset += stride) {
    starts.add(offset)
    starts.add(length - offset - size)
  }
  return starts
}

export function splitMarkerAtlas(bytes: Buffer, idsByHash: ReadonlyMap<string, string>) {
  const page = PNG.sync.read(bytes)
  const tile = new PNG({ width: size, height: size })
  const matches = new Map<string, { x: number; y: number; png: Buffer }>()
  for (const x of origins(page.width)) {
    for (const y of origins(page.height)) {
      PNG.bitblt(page, tile, x, y, size, size, 0, 0)
      const hash = createHash('sha256').update(tile.data).digest('hex')
      const id = idsByHash.get(hash)
      if (id) matches.set(id, { x, y, png: PNG.sync.write(tile) })
    }
  }
  return matches
}

export async function extractMarkerAtlas(ids: ReadonlySet<string | undefined>) {
  const root = process.env.WUWA_MAP_TEXTURES ?? join(tableCache, textureRevision)
  const out = join('artifacts', 'map-marks', 'atlas')
  const sprites = new Map<
    string,
    { input: string; file: string; url: string; x: number; y: number }
  >()
  const targets = Object.entries(bindings).filter(([id]) => ids.has(id))
  await mkdir(out, { recursive: true })
  for (const page of new Set(targets.map(([, entry]) => entry.page))) {
    const path =
      'UIResources/Common/Atlas/WorldMapIcon/T_TPI_Common_WorldMapIcon' + page + '_UIAtlas.png'
    const file = join(root, path)
    const url = textureRoot + path
    if (!existsSync(file)) {
      if (offline) continue
      const response = await fetch(url)
      if (response.status === 404) continue
      if (!response.ok) throw Error('Marker atlas HTTP ' + response.status + ' ' + url)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, new Uint8Array(await response.arrayBuffer()))
    }
    const idsByHash = new Map(
      targets
        .filter(([, entry]) => entry.page === page)
        .map(([id, entry]) => [entry.rgbaSha256, id]),
    )
    for (const [id, { x, y, png }] of splitMarkerAtlas(await readFile(file), idsByHash)) {
      const input = join(out, id + '.png')
      await writeFile(input, png)
      sprites.set(id, { input, file, url, x, y })
    }
  }
  await writeJson(join(out, 'index.json'), {
    size,
    sprites: Object.fromEntries(sprites),
    unmatched: targets.map(([id]) => id).filter((id) => !sprites.has(id)),
  })
  return sprites
}
