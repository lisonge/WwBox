import assert from 'node:assert/strict'
import { FlatTable, behaviourNodes, type openEditorData } from './echo-level-pak.ts'
import type { GameCoordinate, EchoMapLocation } from '#src/features/echo-map/domain/types.ts'

export type SettlementMarker = {
  markId: number
  stateId: number
  name: string
  objectType: number
  relativeType: number
  subType: number
  relativeId: number
  coordinate: GameCoordinate
}
type Spawn = GameCoordinate & {
  stateId: number
  entityId: number
  blueprint: string
  group: string
  refreshDisabled: boolean
}

const component = (row: FlatTable, name: string) =>
  row
    .table(6)
    ?.tables(0)
    .find((r) => r.string(0) === name)
    ?.table(2)

// Some world placements mirror the settlement prefabs, with different capture IDs.
// Require the complete blueprint multiset, including unmapped variants.
export function matchSettlementSpawns<T extends Spawn>(
  rows: T[],
  mark: Pick<SettlementMarker, 'stateId' | 'coordinate'>,
  blueprints: string[],
) {
  const { stateId, coordinate: pos } = mark
  const nearby = rows.filter(
    (r) =>
      r.stateId === stateId &&
      r.group.startsWith('Entity/') &&
      r.refreshDisabled &&
      Math.hypot(r.x - pos.x, r.y - pos.y, r.z - pos.z) <= 32,
  )
  const expected = blueprints.toSorted()
  const matches =
    nearby.length === expected.length &&
    nearby
      .map((r) => r.blueprint)
      .sort()
      .every((bp, i) => bp === expected[i])
  return matches ? nearby : []
}

export function extractSettlements<T extends Spawn>(
  editor: ReturnType<typeof openEditorData>,
  markers: SettlementMarker[],
  definitions: ReadonlyMap<string, { name: string; cost: number }>,
  rows: T[],
) {
  const read = (path: string) => new FlatTable(editor.get(path))
  const overlap = new Set<T>()
  const settlements = markers
    .filter(
      (m) => m.objectType === 19 && m.relativeType === 1 && (m.subType === 9 || m.subType === 10),
    )
    .map((mark) => {
      const { markId, stateId, relativeId: playId, name } = mark
      const config = read('LevelPlays/' + playId + '.bytes')
      const kind: NonNullable<EchoMapLocation['settlement']>['kind'] =
        mark.subType === 9 ? 'NightmareSpawnPoint' : 'MonsterSettlement'
      assert.equal(config.int(4), playId)
      assert.equal(config.int(10), stateId)
      assert.equal(config.byte(6), kind === 'NightmareSpawnPoint' ? 12 : 13)
      assert.equal(config.byte(33), 6)
      assert.equal(config.table(34)?.byte(1), 1)
      const tree = config.table(42)!
      // Exact behavior-tree variable key, used only to verify the spawner roster.
      const configuredLimit = tree
        .tables(0)
        .find((v) => v.string(0) === '怪物单日上限数')!
        .table(3)!
        .int(0)
      const steps = behaviourNodes(tree.table(1)!.table(7)!)
      const prefabIds = steps
        .filter((n) => n.byte(0) === 11 && n.table(19)?.byte(0) === 62)
        .map((n) => n.table(19)!.int(2))
      const tracked = steps
        .filter((n) => n.byte(0) === 8 && n.table(19)?.byte(0) === 8)
        .flatMap((n) =>
          n
            .table(19)!
            .tables(1)
            .flatMap((r) => r.table(10)!.ints(0)),
        )
      assert.deepEqual(prefabIds.toSorted(), tracked.toSorted(), name)
      const counts = new Map<string, number>()
      const blueprints: string[] = []
      const prefabs = prefabIds.map((id) => {
        const prefabRows = read('Prefabs/' + id + '.bytes')
          .tables(6)
          .map((r) => r.table(4)!)
        const spawners = prefabRows.flatMap(
          (r) => component(r, 'SpawnMonsterComponent')?.tables(3) ?? [],
        )
        const creatures = prefabRows.filter((r) => component(r, 'VisionCaptureComponent'))
        if (spawners.length) {
          const ids = spawners.flatMap((r) => r.ints(2))
          assert.deepEqual(ids.toSorted(), creatures.map((r) => r.int(7)).sort(), name)
        }
        for (const row of creatures) {
          const capture = component(row, 'VisionCaptureComponent')!
          assert.equal(capture.byte(0), 0)
          const id = String(capture.int(1))
          assert.ok(definitions.has(id), id)
          blueprints.push(row.string(5))
          counts.set(id, (counts.get(id) ?? 0) + 1)
        }
        return { id, count: creatures.length, spawnGroups: spawners.map((r) => r.ints(2).length) }
      })
      const members = [...counts]
        .map(([echoId, count]) => {
          const { name, cost } = definitions.get(echoId)!
          return { echoId, name, cost, count }
        })
        .sort((a, b) => a.cost - b.cost)
      const total = (cost: number) =>
        members.reduce((n, m) => n + (m.cost === cost ? m.count : 0), 0)
      const c1 = total(1),
        c3 = total(3)
      const limit = c1 + c3
      assert.equal(limit, configuredLimit, name)

      const matched = matchSettlementSpawns(rows, mark, blueprints)
      for (const r of matched) {
        assert.ok(!overlap.has(r))
        overlap.add(r)
      }
      return {
        kind,
        markId,
        stateId,
        playId,
        name,
        limit,
        c1,
        c3,
        members,
        prefabs,
        matchedEntityIds: matched.map((r) => r.entityId),
      }
    })
  return { settlements, overlap }
}
