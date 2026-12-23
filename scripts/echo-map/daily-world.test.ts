import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completedWorldCondition, dailySchedule } from './lib/game/spawn-refresh.ts'
import {
  completedShowCondition,
  markExclusion,
  loadMarkRules,
  navigationPointType,
} from './lib/game/map-mark-rules.ts'

test('daily schedules require a daily reset or a full-day cooldown', () => {
  assert.ok(dailySchedule(2, 1, 4))
  assert.ok(dailySchedule(1, 0, 86400))
  assert.ok(!dailySchedule(2, 2, 4))
  assert.ok(!dailySchedule(1, 0, 1800))
  assert.ok(!dailySchedule(0, 0, 0))
})

test('completed quest groups replace their pre-completion spawns', () => {
  assert.ok(completedWorldCondition(1, 3, 0))
  assert.ok(!completedWorldCondition(1, 3, 1))
  assert.ok(completedWorldCondition(1, 2, 1))
  assert.ok(!completedWorldCondition(1, 2, 0))
  assert.ok(!completedWorldCondition(9, 0, 0))
})

test('completed account satisfies permanent unlocks but not in-progress quest states', () => {
  const step = (value: string) => ({
    Id: 1,
    Type: 'NewQuestStepState',
    NeedNum: 1,
    LimitParams: [{ Key: 'State', Value: value }],
  })
  const show = { id: 1, relation: 0, complete: true, conditions: [step('2'), step('3')] }
  assert.ok(!completedShowCondition(show))
  assert.ok(completedShowCondition({ ...show, relation: 1 }))
  assert.ok(!completedShowCondition({ ...show, complete: false, conditions: [step('3')] }))
})

test('a map entrance must survive completion, event expiry and display filtering', () => {
  const beacon = {
    createOnStart: true,
    mapShow: 3,
    show: null,
    activities: [],
    worldMapHidden: false,
    gameplay: null,
    boss: false,
    weekly: false,
    transfer: { type: 2 },
    fixedNpc: false,
    dungeonEntrance: false,
    objectType: 6,
    subType: 0,
    finishShow: 0,
    showCondition: 0,
  }
  assert.equal(markExclusion(beacon), undefined)
  assert.equal(markExclusion({ ...beacon, mapShow: 0 }), 'otherDisplay')
  assert.equal(markExclusion({ ...beacon, createOnStart: false }), 'runtime')
  const challenge = { ...beacon, objectType: 29 }
  assert.equal(markExclusion(challenge), undefined)
  const race = { ...challenge, showCondition: -2 }
  assert.equal(markExclusion(race), undefined)
  assert.equal(markExclusion({ ...race, finishShow: 1 }), undefined)
  const replay = { ...challenge, finishTextId: 'MapMark_133001_MarkDesc_Finish' }
  assert.equal(markExclusion(replay), undefined)
  assert.equal(markExclusion({ ...replay, mapShow: 0 }), 'otherDisplay')
  const station = {
    ...beacon,
    objectType: 47,
    finishShow: 1,
  }
  assert.equal(markExclusion(station), undefined)
  const timed = {
    source: 'flagstronghold',
    id: 1,
    title: undefined,
    openType: 0,
    permanentSort: -1,
    condition: null,
  }
  assert.equal(markExclusion({ ...race, finishShow: 1, activities: [timed] }), 'activity')
  const permanent = { ...timed, source: 'phantombattlechallenge', permanentSort: 38900 }
  const duel = { ...beacon, objectType: 45, activities: [permanent] }
  assert.equal(markExclusion(duel), undefined)
  assert.equal(markExclusion({ ...duel, worldMapHidden: true }), 'otherDisplay')
  assert.equal(
    markExclusion({ ...duel, show: { id: 1, relation: 0, conditions: [], complete: false } }),
    'condition',
  )
})

test('entrances resolve through configuration references regardless of displayed names or artwork', async () => {
  const tables: Record<string, unknown[]> = {
    'bin-instancedungeonentrance': [
      { Id: 8002, MarkId: 301205, TeleportEntityConfigId: 204800000 },
    ],
    'bin-activity': [1, 2].map((Id) => ({
      Id,
      Title: 'title-key',
      Desc: 'description-key',
      PermanentSort: -1,
    })),
    'bin-trackmoonactivity': [{ Id: 1, FocusMarkId: 380033 }],
    'bin-feixuepreheat': [{ ActivityId: 2, QuestId: 197800001 }],
  }
  const rules = await loadMarkRules(async <T>(key: string) => (tables[key] ?? []) as T[])
  const mark = {
    MarkId: 301205,
    MapId: 8,
    RelativeId: 8002,
    RelativeType: 0,
    ObjectType: 6,
    EntityConfigId: 204800000,
    MarkTitle: 'title-key',
    MarkDesc: 'other-key',
    ShowCondition: -1,
  }
  const entrance = rules.forMark(mark, [])
  assert.ok(entrance.dungeonEntrance)
  assert.deepEqual(entrance.activities, [])
  assert.ok(!rules.forMark({ ...mark, MarkId: 301204 }, []).dungeonEntrance)
  assert.ok(!rules.forMark({ ...mark, EntityConfigId: 129000000 }, []).dungeonEntrance)
  assert.ok(!rules.forMark({ ...mark, RelativeId: 8003 }, []).dungeonEntrance)
  const activity = rules.forMark({ ...mark, MarkDesc: 'description-key' }, [])
  assert.deepEqual(
    activity.activities.map((a) => a.id),
    [1, 2],
  )
  assert.deepEqual(
    rules.forMark(mark, [197800001]).activities.map((a) => a.id),
    [2],
  )
  assert.deepEqual(
    rules.forMark({ ...mark, MarkId: 1220011 }, [], 380033).activities.map((a) => a.id),
    [1],
  )
})

test('shared names and icons never determine point type', () => {
  const mark = { name: 'same', icon: 'same', weekly: false, boss: false, transfer: { type: 3 } }
  assert.equal(navigationPointType(mark), 'landmark')
  assert.equal(navigationPointType({ ...mark, boss: true }), 'normal-boss')
  assert.equal(navigationPointType({ ...mark, boss: true, weekly: true }), 'weekly-boss')
  assert.equal(navigationPointType({ ...mark, transfer: { type: 1 } }), 'central-beacon')
  assert.equal(navigationPointType({ ...mark, transfer: { type: 2 } }), 'small-beacon')
})
