import { projectPath, readJson } from './files.ts'
import { assembleMapDataset } from '#src/features/echo-map/domain/map-data.ts'
import { gameCatalog } from '#src/features/echo-map/data/static-data.ts'
import { readGamePoints } from '../build-points.ts'
export async function readMapDataset() {
  const [base, points] = await Promise.all([
    readJson(projectPath('public', 'data', 'map-data.json')),
    readGamePoints(),
  ])
  return assembleMapDataset(base, points, gameCatalog)
}
