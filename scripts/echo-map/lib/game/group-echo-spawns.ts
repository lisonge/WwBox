import type { GameCoordinate } from '#src/features/echo-map/domain/types.ts'

export type Spawn = GameCoordinate & {
  stateId: number
  levelId: string | null
  inverted: boolean
  areaId: number
  group: string
  entityId: number
  echoId: string
}

type SpawnGroup = { anchor: Spawn; rows: Spawn[] }
const horizontalLimit = 20
const heightLimit = 3
const distance = (a: GameCoordinate, b: GameCoordinate) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function centralSpawn(rows: Spawn[], candidates = rows) {
  const center = rows.reduce(
    (s, r) => ({
      x: s.x + r.x / rows.length,
      y: s.y + r.y / rows.length,
      z: s.z + r.z / rows.length,
    }),
    { x: 0, y: 0, z: 0 },
  )
  return candidates.reduce((a, r) => (distance(r, center) < distance(a, center) ? r : a))
}

function nearby(a: Spawn, b: Spawn) {
  return (
    a.stateId === b.stateId &&
    a.levelId === b.levelId &&
    a.inverted === b.inverted &&
    Math.abs(a.z - b.z) <= heightLimit &&
    Math.hypot(a.x - b.x, a.y - b.y) <= horizontalLimit
  )
}

function mergeNearby(groups: SpawnGroup[]) {
  const sorted = [...groups].sort(
    (a, b) => a.anchor.x - b.anchor.x || a.anchor.entityId - b.anchor.entityId,
  )
  const merged = new Set<SpawnGroup>()
  for (const [i, group] of sorted.entries()) {
    if (merged.has(group)) continue
    const anchors = [group.anchor]
    for (let j = i + 1; j < sorted.length; j++) {
      const next = sorted[j]
      if (next.anchor.x - group.anchor.x > horizontalLimit) break
      // Compare every original anchor so a chain of neighbours cannot bridge distant camps.
      if (merged.has(next) || !anchors.every((a) => nearby(a, next.anchor))) continue
      anchors.push(next.anchor)
      group.rows.push(...next.rows)
      merged.add(next)
    }
    if (anchors.length > 1) {
      group.rows.sort((a, b) => a.entityId - b.entityId)
      // A large first-pass group can pull the centroid beyond the merge radius.
      const candidates = group.rows.filter((r) => anchors.every((a) => nearby(a, r)))
      group.anchor = centralSpawn(group.rows, candidates)
    }
  }
  return groups.filter((g) => !merged.has(g))
}

export function groupEchoSpawns(spawns: Spawn[]) {
  const owners = new Map<string, Spawn[]>()
  for (const row of spawns) {
    const key = [row.stateId, row.group, row.levelId, row.inverted].join(':')
    const rows = owners.get(key)
    if (rows) rows.push(row)
    else owners.set(key, [row])
  }
  const groups: SpawnGroup[] = []
  for (const rows of owners.values()) {
    let pending = rows.sort((a, b) => a.entityId - b.entityId)
    while (pending.length) {
      const anchor = centralSpawn(pending)
      groups.push({ anchor, rows: pending.filter((r) => distance(r, anchor) <= 25) })
      pending = pending.filter((r) => distance(r, anchor) > 25)
    }
  }
  return { beforeMerge: groups.length, groups: mergeNearby(groups) }
}
