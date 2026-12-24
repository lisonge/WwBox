import { mapDatasetSchema, mapDataSchema, mapCatalogDataSchema } from './schema.ts'
import { mapTileOverrides } from '../data/official-asset-urls.ts'
import type { MapDataset } from './types.ts'

// Keep the complete game catalog for extraction and validation. Only C1/C3
// Sonata members are farming targets. Boss entrances remain navigation points.
export function selectMapDataset(source: MapDataset): MapDataset {
  const located = new Set(source.echoLocations.flatMap((p) => p.members.map((m) => m.echoId)))
  const sonatas = source.sonatas
    .map((s) => ({
      ...s,
      c1EchoIds: s.c1EchoIds.filter((id) => located.has(id)),
      c3EchoIds: s.c3EchoIds.filter((id) => located.has(id)),
      c4EchoIds: [],
    }))
    .filter((s) => s.c1EchoIds.length || s.c3EchoIds.length)
  const ids = new Set(sonatas.flatMap((s) => [...s.c1EchoIds, ...s.c3EchoIds]))
  const echoes = source.echoes.filter((e) => ids.has(e.id))
  const echoLocations = source.echoLocations.flatMap((point) => {
    const members = point.members.filter((m) => ids.has(m.echoId))
    return members.length ? [{ ...point, members }] : []
  })
  return { ...source, sonatas, echoes, echoLocations }
}

export function assembleMapDataset(
  base: unknown,
  points: unknown,
  gameCatalog: unknown,
): MapDataset {
  const map = mapDataSchema.parse(base)
  for (const [id, { url }] of Object.entries(mapTileOverrides)) {
    const stateId = id.split('_')[0]
    map.source.tileUrls[`${stateId}/${id}.png`] = url
  }
  const catalog = mapCatalogDataSchema.parse(gameCatalog)
  if (
    !points ||
    typeof points !== 'object' ||
    !('gameRevision' in points) ||
    points.gameRevision !== catalog.source.gameRevision
  )
    throw Error('Mismatched game snapshot')
  return mapDatasetSchema.parse({
    ...points,
    ...map,
    ...catalog,
    source: { ...map.source, ...catalog.source },
  })
}
