import {
  GAME_COORDINATE_RATE,
  officialToMapCoordinate,
} from '#src/features/echo-map/domain/projection.ts'
import type {
  GameCoordinate,
  GravityType,
  MapStateDefinition,
} from '#src/features/echo-map/domain/types.ts'

export function pointContext(states: MapStateDefinition[]) {
  const gravityMaps = new Set(states.filter((s) => s.gravityTiles.length).map((s) => s.id))
  const tiles = new Set(
    states.flatMap((s) => s.layeredMaps.flatMap((l) => l.floors.map((f) => s.id + '/' + f.id))),
  )
  function base(
    stateId: number,
    countryId: number | null,
    levelId: string | null,
    reversed: boolean,
    p: GameCoordinate,
  ) {
    const gravityType: GravityType | null = gravityMaps.has(stateId) ? (reversed ? 2 : 1) : null
    return {
      stateId,
      countryId,
      levelId: levelId && tiles.has(stateId + '/' + levelId) ? levelId : null,
      gravityType,
      coordinate: officialToMapCoordinate(p.x * GAME_COORDINATE_RATE, p.y * GAME_COORDINATE_RATE),
      gameCoordinate: { x: p.x, y: p.y, z: p.z },
    }
  }
  return { base, gravityMaps, tiles }
}
