import { calculateTileExtent } from '#src/features/echo-map/domain/projection.ts'
import { projectPath, readJson, writeJson } from './lib/files.ts'
import type { SourceManifest } from '#src/features/echo-map/domain/types.ts'
import { normalizeLayers, normalizeGravityTiles } from './lib/map/normalize.ts'
import { buildFloorCoverage } from './lib/map/floor-coverage.ts'
import { fetchMapConfiguration, fetchStatePayloads } from './lib/map/source.ts'
const TILE_WIDTH = 1024
const mapFetchedAt = new Date().toISOString()
const configuration = await fetchMapConfiguration()
const statePayloads = await fetchStatePayloads(configuration)
const normalizedStates = statePayloads.map(({ state, layerData, gravityData }) => {
  const tileIds = configuration.tileIdsByState[String(state.id)] ?? []
  return {
    id: state.id,
    name: state.name,
    tileIds,
    gravityTiles: normalizeGravityTiles(gravityData),
    tileExtent: calculateTileExtent(tileIds),
    layeredMaps: normalizeLayers(layerData),
  }
})
const states = await buildFloorCoverage(normalizedStates, configuration.resourceHash)
const file = projectPath('public', 'data', 'map-data.json')
const { source } = await readJson<{ source: Pick<SourceManifest, 'mapResourceHash' | 'tileUrls'> }>(
  file,
)
const tileUrls = source.mapResourceHash === configuration.resourceHash ? source.tileUrls : {}

await writeJson(
  file,
  {
    version: 3,
    states,
    source: {
      generatedAt: mapFetchedAt,
      mapFetchedAt,
      mapResourceHash: configuration.resourceHash,
      tileWidth: TILE_WIDTH,
      coordinateRate: 100,
      coordinateScaleBase: 850,
      sourceUrls: { officialMap: 'https://www.kurobbs.com/mc/map/' },
      tileUrls,
    },
  },
  { compact: true },
)
if (!Object.keys(tileUrls).length) console.log('Run pnpm map:tiles to publish this map revision.')
