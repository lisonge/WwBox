import type { MapStateDefinition } from '#src/features/echo-map/domain/types.ts'
import { mapTileOverrides } from '#src/features/echo-map/data/official-asset-urls.ts'
import { STATIC_ROOT } from './normalize.ts'

export function officialTilePaths(states: MapStateDefinition[]) {
  return states.flatMap((state) => [
    ...state.tileIds.filter((id) => !mapTileOverrides[id]).map((id) => `${state.id}/${id}.png`),
    ...state.gravityTiles.map((path) => state.id + path),
    ...state.layeredMaps.flatMap((group) =>
      group.floors.flatMap((floor) => floor.tiles.map((path) => state.id + path)),
    ),
  ])
}

export function officialTileUrl(hash: string, path: string) {
  return `${STATIC_ROOT}/mcmap/tiles/${hash}/${path}`
}
