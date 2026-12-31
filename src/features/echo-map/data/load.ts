import baseJson from '#root/data/build/map-base.json?raw'
import coverageUrl from '#root/data/build/map-coverage.json?url'
import pointsUrl from '#root/data/build/game-points.json?url'
import { createProgressCatalog } from '#src/lib/progress-catalog.ts'
import type { MapBase, MapCoverage, MapDataset, MapPointLocations } from '../domain/types.ts'
import { mapCatalogDataSchema } from '../domain/schema.ts'
import { selectMapDataset } from '../domain/map-data.ts'

const manifest: MapBase & { pointsVersion: string; coverageVersion: string } = JSON.parse(baseJson)
export const mapBase: MapBase = manifest

const points = createProgressCatalog({
  key: 'map-points',
  version: manifest.pointsVersion,
  format: 1,
  url: pointsUrl,
  errorKey: 'echoMap.failed',
  parse(input) {
    const data = input as MapPointLocations
    if (data.gameRevision !== mapBase.source.gameRevision) throw Error('Mismatched game snapshot')
    return data
  },
})
const coverage = createProgressCatalog({
  key: 'map-coverage',
  version: manifest.coverageVersion,
  format: 1,
  url: coverageUrl,
  errorKey: 'echoMap.failed',
  parse: (input) => input as MapCoverage,
})

let dataset: MapDataset | undefined
export async function loadMapDataset() {
  if (dataset) return dataset
  const [locations, layers, { gameCatalog }] = await Promise.all([
    points.load(),
    coverage.load(),
    import('./static-data.ts'),
  ])
  // The build validates the complete dataset before splitting it into these resources.
  return (dataset ??= selectMapDataset({
    ...locations,
    ...mapCatalogDataSchema.parse(gameCatalog),
    version: mapBase.version,
    source: mapBase.source,
    states: mapBase.states.map((state) => ({
      ...state,
      layeredMaps: state.layeredMaps.map((group) => ({
        ...group,
        coverage: layers[state.id + ':' + group.id],
      })),
    })),
  }))
}
