import { projectPath, readJson } from './files.ts'
import { assembleMapDataset } from '#src/features/echo-map/domain/map-data.ts'
import { gameCatalog } from '#src/features/echo-map/data/static-data.ts'
export async function readMapDataset() {
  const [base, points] = await Promise.all(
    ['map-data.json', 'game-points.json'].map((name) =>
      readJson(projectPath('public', 'data', name)),
    ),
  )
  return assembleMapDataset(base, points, gameCatalog)
}
