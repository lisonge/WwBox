import mapUrl from '#root/data/echo-map/source/map-data.json?url'
import pointsUrl from '#root/data/build/game-points.json?url'
import { assembleMapDataset, selectMapDataset } from '../domain/map-data.ts'
import { gameCatalog } from './static-data.ts'

async function fetchPublishedData(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Map resource ${url}: HTTP ${response.status}`)
  return response.json()
}

export async function loadMapDataset() {
  const [base, points] = await Promise.all([mapUrl, pointsUrl].map(fetchPublishedData))
  return selectMapDataset(assembleMapDataset(base, points, gameCatalog))
}
