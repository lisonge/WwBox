import type { MapNavigationCountry, RegionLabel } from '#src/features/echo-map/domain/types.ts'
import { officialToMapCoordinate } from '#src/features/echo-map/domain/projection.ts'
import type { extractMapMarks } from './extract-map-marks.ts'

type RegionSource = Pick<
  Awaited<ReturnType<typeof extractMapMarks>>,
  'areas' | 'labels' | 'countries' | 'worldStates' | 'names'
>

export function buildMapRegions({ areas, labels, countries, worldStates, names }: RegionSource) {
  // Smaller places can reuse an area's Title. Only the area's own delivery
  // mark identifies its actual destination in the world map menu.

  const regionLabels: RegionLabel[] = []
  const entries: { id: string; area: (typeof areas)[number] }[] = []
  const text = (id: string) => {
    const name = names.get(id)
    if (!name) throw Error('Missing map text: ' + id)
    return name
  }
  for (const label of labels) {
    const { stateId, markId, coordinate, textId } = label
    const mapAreas = areas.filter((a) => a.MapConfigId === stateId)
    const destinations = mapAreas.filter((a) => a.DeliveryMarkId === markId)
    const area = destinations.find((a) => a.Level === 2)
    const id = 'region-' + markId
    const matches = destinations.length ? destinations : mapAreas.filter((a) => a.Title === textId)
    const countriesForMark = new Set(matches.map((a) => a.CountryId))
    if (countriesForMark.size !== 1) throw Error('Expected one country for mark ' + markId)
    const countryId = matches[0].CountryId
    regionLabels.push({
      id,
      name: text(textId),
      textId,
      stateId,
      countryId,
      level: area ? 2 : 3,
      coordinate: officialToMapCoordinate(coordinate.x * 100, coordinate.y * 100),
    })
    if (area) entries.push({ id, area })
  }
  entries.sort(
    ({ area: a }, { area: b }) => a.SortIndex - b.SortIndex || a.DeliveryMarkId - b.DeliveryMarkId,
  )
  const mapNavigation: MapNavigationCountry[] = []
  for (const { Id: id, Title: textId } of countries) {
    const regions = entries.filter((e) => e.area.CountryId === id)
    if (!regions.length) continue
    const states = worldStates.filter((s) => Number(s.CountryId) === id)
    const groups: MapNavigationCountry['groups'] = []
    if (states.length > 1) {
      for (const state of states) {
        const regionIds = regions.filter((e) => e.area.StateId === state.StateId).map((e) => e.id)
        if (regionIds.length)
          groups.push({
            id: String(state.StateId),
            textId: state.StateName,
            name: text(state.StateName),
            regionIds,
          })
      }
    }
    mapNavigation.push({
      id,
      textId,
      name: text(textId),
      groups,
      regionIds: regions.map((e) => e.id),
    })
  }
  return { regionLabels, mapNavigation }
}
