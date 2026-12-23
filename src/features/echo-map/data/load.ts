import { assembleMapDataset, selectMapDataset } from '../domain/map-data.ts'
import { gameCatalog } from './static-data.ts'

async function fetchPublishedData(filename: string): Promise<unknown> {
  const response = await fetch('/echo-map/' + filename, { cache: 'no-cache' })
  if (!response.ok) throw new Error(`Map resource ${filename}: HTTP ${response.status}`)
  return response.json()
}

export async function loadMapDataset() {
  const [base, points] = await Promise.all(
    ['map-data.json', 'game-points.json'].map(fetchPublishedData),
  )
  return selectMapDataset(assembleMapDataset(base, points, gameCatalog))
}
