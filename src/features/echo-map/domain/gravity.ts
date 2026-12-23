import type { GravityType, MapStateDefinition } from './types.ts'

export function hasGravityMap(state: MapStateDefinition | null | undefined): boolean {
  return (state?.gravityTiles.length ?? 0) > 0
}

export function matchesGravity(
  gravity: GravityType | null | undefined,
  selected: GravityType | null | undefined,
): boolean {
  if (selected === null || selected === undefined) return true

  return gravity === selected || (gravity == null && selected === 1)
}
