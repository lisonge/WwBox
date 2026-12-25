import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  EchoMapLocation,
  MapData,
  MapPointLocations,
} from '#src/features/echo-map/domain/types.ts'
import { isMainModule, projectPath, readJson, writeJson } from './lib/files.ts'
import { groupEchoSpawns, type Spawn } from './lib/game/group-echo-spawns.ts'
import { pointContext } from './lib/game/point-base.ts'

export type EchoSpawnSource = {
  gameRevision: string
  countriesByArea: Record<number, number | null>
  spawns: Spawn[]
}

export type MapPointSource = Omit<MapPointLocations, 'echoLocations'> & {
  settlements: EchoMapLocation[]
}

function mergePoints(
  source: EchoSpawnSource,
  points: MapPointSource,
  map: MapData,
): MapPointLocations {
  if (source.gameRevision !== points.gameRevision) throw Error('Mismatched point source revisions')
  const { base, gravityMaps } = pointContext(map.states)
  const { groups } = groupEchoSpawns(
    source.spawns.map((row) => ({
      ...row,
      inverted: gravityMaps.has(row.stateId) && row.inverted,
    })),
  )
  const echoLocations: EchoMapLocation[] = groups.map(({ anchor, rows }) => {
    const members = new Map<string, number>()
    for (const r of rows) members.set(r.echoId, (members.get(r.echoId) ?? 0) + 1)
    const { stateId, areaId, levelId, entityId } = anchor
    return {
      ...base(stateId, source.countriesByArea[areaId], levelId, anchor.inverted, anchor),
      id: 'spawn-' + stateId + '-' + entityId,
      entityIds: rows.map((r) => r.entityId),
      members: [...members].map(([echoId, count]) => ({ echoId, count })),
      typeName: '',
      iconUrl: '',
    }
  })
  const { gameRevision, settlements, ...navigation } = points
  echoLocations.push(...settlements)
  return { gameRevision, echoLocations, ...navigation }
}

async function buildGamePoints() {
  const root = projectPath()
  const output = join(root, 'public/echo-map/game-points.json')
  const cache = join(root, 'artifacts/echo-map/points-cache.json')
  const inputs = [
    'data/echo-map/generated/echo-spawns.json',
    'data/echo-map/generated/map-points.json',
    'public/echo-map/map-data.json',
    'scripts/echo-map/build-points.ts',
    'scripts/echo-map/lib/game/group-echo-spawns.ts',
    'scripts/echo-map/lib/game/point-base.ts',
    'scripts/echo-map/lib/files.ts',
    'src/features/echo-map/domain/projection.ts',
  ]
  const contents = await Promise.all(inputs.map((file) => readFile(join(root, file))))
  const hash = createHash('sha256')
  for (const text of contents) hash.update(text).update('\0')
  const key = hash.digest('hex')
  if (
    existsSync(output) &&
    existsSync(cache) &&
    (await readJson<{ key: string }>(cache)).key === key
  ) {
    return { output, cached: true }
  }

  const [spawns, points, map] = contents
  const merged = mergePoints(
    JSON.parse(spawns.toString()),
    JSON.parse(points.toString()),
    JSON.parse(map.toString()),
  )
  await writeJson(output, merged, { compact: true })
  await writeJson(cache, { key })
  return { output, cached: false }
}

export async function readGamePoints() {
  const { output } = await buildGamePoints()
  return readJson<MapPointLocations>(output)
}

if (isMainModule(import.meta.url)) {
  const { cached } = await buildGamePoints()
  console.log(cached ? 'Map points cache hit' : 'Generated map points')
}
