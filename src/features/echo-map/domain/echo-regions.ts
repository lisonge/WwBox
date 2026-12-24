import { MAIN_MAP_STATE_ID, pointRegionResolver } from './point-region.ts'
import type { MapDataset } from './types.ts'

export interface EchoRegion {
  id: string
  stateId: number
  name: string
  countryId: number
  count: number
  extent: [number, number, number, number]
}

export function echoRegionGroups(data: MapDataset, echoes: readonly string[]) {
  if (!echoes.length) return []
  const selected = new Set(echoes)
  const resolve = pointRegionResolver(data)
  const regions = new Map<string, EchoRegion>()
  for (const { stateId, coordinate, members } of data.echoLocations) {
    if (!members.some((m) => selected.has(m.echoId))) continue
    const { mapX: x, mapY: y } = coordinate
    const region = resolve(stateId, [x, y])
    if (!region) continue
    const id = `${stateId}:${region.id}`
    let area = regions.get(id)
    if (!area) {
      const state = data.states.find((s) => s.id === stateId)!
      const country = data.mapNavigation.find((c) => c.id === region.countryId)!
      const name =
        stateId === MAIN_MAP_STATE_ID || state.name === country.name ? region.name : state.name
      area = { id, stateId, name, countryId: country.id, count: 0, extent: [x, y, x, y] }
      regions.set(id, area)
    }
    area.count++
    const bounds = area.extent
    bounds[0] = Math.min(bounds[0], x)
    bounds[1] = Math.min(bounds[1], y)
    bounds[2] = Math.max(bounds[2], x)
    bounds[3] = Math.max(bounds[3], y)
  }
  const destinations = [...regions.values()].sort(
    (a, b) => a.stateId - b.stateId || a.id.localeCompare(b.id),
  )
  return data.mapNavigation.flatMap(({ id, name }) => {
    const entries = destinations.filter((r) => r.countryId === id)
    return entries.length ? [{ id, name, entries }] : []
  })
}
