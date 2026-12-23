import { fetchJson, fetchOptionalJson, mapHeaders, postFormJson } from '../http.ts'
import { asArray, asNumber, asRecord, asString } from '../raw.ts'
import { STATIC_ROOT } from './normalize.ts'
import type { MapConfiguration, MapStatePayload } from './types.ts'

const OFFICIAL_API = 'https://api.kurobbs.com'

export async function fetchMapConfiguration(): Promise<MapConfiguration> {
  const headers = mapHeaders(8)
  const [resourceResponse, selectionResponse, tileResponse] = await Promise.all([
    postFormJson<unknown>(`${OFFICIAL_API}/map/core/config/getMapResource`, headers, {}),
    fetchJson<unknown>(`${OFFICIAL_API}/map/core/position/getMapStateSelection`, { headers }),
    postFormJson<unknown>(`${OFFICIAL_API}/map/core/config/getMapIdList`, headers, {}),
  ])
  const resourceRoot = asRecord(resourceResponse, 'map resource response')
  const selectionRoot = asRecord(selectionResponse, 'map selection response')
  const tileRoot = asRecord(tileResponse, 'map tile response')
  const selectionData = asRecord(selectionRoot.data, 'map selection data')
  const states = asArray(selectionData.state, 'map states').map((value) => {
    const state = asRecord(value, 'map state')
    return { id: asNumber(state.id), name: asString(state.name) }
  })
  const rawTiles = asRecord(tileRoot.data, 'map tile data')
  const tileIdsByState = Object.fromEntries(
    Object.entries(rawTiles).map(([stateId, ids]) => [
      stateId,
      asArray(ids, `tiles ${stateId}`).map((id) => asString(id)),
    ]),
  )

  return {
    resourceHash: asString(resourceRoot.data),
    states,
    tileIdsByState,
  }
}

export async function fetchStatePayloads(
  configuration: MapConfiguration,
): Promise<MapStatePayload[]> {
  return Promise.all(
    configuration.states.map(async (state) => {
      const [layerData, gravityData] = await Promise.all([
        fetchOptionalJson<unknown>(
          `${STATIC_ROOT}/mcmap/layer/${configuration.resourceHash}/${state.id}/layer.json`,
          [],
        ),
        fetchJson<unknown>(
          `${STATIC_ROOT}/mcmap/gravity/${configuration.resourceHash}/${state.id}/gravity.json`,
        ),
      ])
      return { state, layerData, gravityData }
    }),
  )
}
