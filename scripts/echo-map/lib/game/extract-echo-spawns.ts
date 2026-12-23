import { FlatTable, openEditorData } from './echo-level-pak.ts'
import { extractSettlements, type SettlementMarker } from './settlements.ts'
import {
  findDailyFollowups,
  questStepSpawns,
  readSpawnPlay,
  spawnOwnership,
  spawnPlayId,
} from './spawn-refresh.ts'

type XYZ = { x: number; y: number; z: number }
export function extractSpawns(
  client: string,
  maps: Set<number>,
  echoes: { id: string; name: string; cost: number }[],
  markers: SettlementMarker[],
) {
  const catalog = new Map(echoes.map((e) => [e.id, e]))
  const editor = openEditorData(client)
  const filters: Record<string, number> = {}
  const skip = (reason: string) => {
    filters[reason] = (filters[reason] ?? 0) + 1
  }
  type Spawn = XYZ & {
    stateId: number
    entityId: number
    echoId: string
    areaId: number
    blueprint: string
    patch: boolean
    group: string
    daily?: string
    inverted: boolean
    refreshDisabled: boolean
    stopAfterReward: boolean
  }
  const candidates: Spawn[] = [],
    unmapped: Spawn[] = []
  function extract(path: string) {
    const stateId = Number(path.split('/')[1])
    if (!maps.has(stateId)) return
    const entity = new FlatTable(editor.get(path))
    // The component's capture ID is the PhantomItem MonsterId. A blueprint
    // or the combat attribute ID can represent a different form of the enemy.
    let capture: FlatTable | undefined,
      reward: FlatTable | undefined,
      refresh: FlatTable | undefined
    for (const row of entity.table(6)?.tables(0) ?? []) {
      const name = row.string(0)
      if (name === 'VisionCaptureComponent') capture = row.table(2)
      if (name === 'RewardComponent') reward = row.table(2)
      if (name === 'RefreshComponent') refresh = row.table(2)
    }
    if (!capture) return
    if (entity.byte(9)) return skip('hidden')
    if (capture.byte(0)) return skip('captureDisabled')
    if (!reward || reward.byte(0)) return skip('rewardUnavailable')
    const position = entity.table(15)?.table(0)
    if (!position) return skip('noPosition')
    const entityId = entity.int(7)
    if (path !== 'Levels/' + stateId + '/' + entityId + '.bytes')
      throw Error('Mismatched entity ID: ' + path)
    const echoId = String(capture.int(1))
    // Unreal positions are centimetres. Keep sub-metre precision when comparing.
    const metres = (field: number) => Math.round(position.float(field) * 100) / 10000
    const row = {
      stateId,
      entityId,
      echoId,
      areaId: entity.int(17),
      blueprint: entity.string(5),
      patch: editor.patched(path),
      inverted: Math.abs(entity.table(15)?.table(1)?.float(0) ?? 0) > 90,
      ...spawnOwnership(editor, stateId, entityId, refresh),
      refreshDisabled: refresh?.byte(0) === 1,
      stopAfterReward: refresh?.byte(3) === 1,
      x: metres(0),
      y: metres(1),
      z: metres(2),
    }
    if (catalog.has(echoId)) candidates.push(row)
    else unmapped.push(row)
  }
  try {
    for (const path of editor.paths) if (path.startsWith('Levels/')) extract(path)
    const { settlements, overlap } = extractSettlements(editor, markers, catalog, [
      ...candidates,
      ...unmapped,
    ])
    // Only consider plays with available spawn entities. Never group the first
    // encounter into the nearby daily spawns, even when their blueprints match.
    const plays = new Map<number, ReturnType<typeof readSpawnPlay>>()
    const questSteps = new Map<number, Map<number, string>>()
    for (const row of candidates) {
      const id = spawnPlayId(row.group)
      if (id === undefined || plays.has(id) || row.stopAfterReward) continue
      const config = new FlatTable(editor.get('LevelPlays/' + id + '.bytes'))
      const play = readSpawnPlay(config)
      plays.set(id, play)
      if (!play.noRefresh) continue
      const steps = questStepSpawns(config, editor)
      if (steps.size) questSteps.set(id, steps)
    }
    const followups = findDailyFollowups(plays)
    function exclusion(row: Spawn) {
      if (overlap.has(row)) return 'settlement'
      if (row.stopAfterReward) return 'stopAfterReward'
      if (catalog.get(row.echoId)!.cost === 4) return 'boss'
      const id = spawnPlayId(row.group)
      if (id !== undefined) {
        if (followups.has(id)) return 'initialEncounter'
        if (questSteps.get(id)?.has(row.entityId)) return 'questStep'
        const play = plays.get(id)!
        if (play.daily && play.stateId === row.stateId) row.daily = 'play'
        if (!row.daily) return play.noRefresh ? 'noPlayRefresh' : 'otherSchedule'
      }
      if (!row.daily) return 'unconfirmedRefresh'
    }
    const exclusions = new Map<Spawn, string>()
    const wild = candidates.filter((row) => {
      const reason = exclusion(row)
      if (!reason) return true
      exclusions.set(row, reason)
      return skip(reason)
    })
    return {
      candidates,
      exclusions,
      wild,
      settlements,
      overlap,
      plays,
      followups,
      questSteps,
      unmapped: unmapped.filter((r) => !overlap.has(r)),
      filters,
      packages: editor.packages,
    }
  } finally {
    editor.close()
  }
}
