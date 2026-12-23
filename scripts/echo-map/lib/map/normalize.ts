import type { LayeredMapDefinition } from '#src/features/echo-map/domain/types.ts'
import { asArray, asRecord, asString } from '../raw.ts'

export const STATIC_ROOT = 'https://web-static.kurobbs.com'

export function normalizeGravityTiles(value: unknown): string[] {
  // Maps without gravity resources return an empty object or an empty array.
  if (Array.isArray(value) && value.length === 0) return []
  const data = asRecord(value, 'gravity map')
  if (Object.keys(data).some((key) => key !== '2')) throw new Error('Unknown map gravity mode')
  const tiles =
    data['2'] === undefined
      ? []
      : asArray(data['2'], 'negative gravity tiles').map((tile) => {
          const path = asString(tile)
          if (!/^\/2\/-?\d+_-?\d+\.png$/u.test(path))
            throw new Error(`Invalid reverse gravity tile: ${path}`)
          return path
        })
  if (new Set(tiles).size !== tiles.length) throw new Error('Duplicate reverse gravity tile')
  return tiles
}

export function normalizeLayers(value: unknown): LayeredMapDefinition[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.map((rawLayer) => {
    const layer = asRecord(rawLayer, 'layered map')
    const layeredMapId = asString(layer.id)
    const floors = Array.isArray(layer.floors) ? layer.floors : []
    return {
      id: layeredMapId,
      name: asString(layer.name),
      coverage: [],
      floors: floors.map((rawFloor) => {
        const floor = asRecord(rawFloor, 'layered map floor')
        return {
          id: asString(floor.id),
          name: asString(floor.name),
          layeredMapId,
          tiles: Array.isArray(floor.tiles) ? floor.tiles.map((tile) => asString(tile)) : [],
        }
      }),
    }
  })
}
