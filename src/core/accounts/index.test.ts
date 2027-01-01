import assert from 'node:assert/strict'
import test from 'node:test'
import { activeAccount, archiveList, indexAccounts } from './index.ts'
import type { QuestFile } from './quests.ts'

const a = '2026-01-01T00:00:00Z'
const b = '2026-02-01T00:00:00Z'
const c = '2026-03-01T00:00:00Z'
const progress: QuestFile = {
  uid: '42',
  schemaVersion: 2,
  kind: 'quest-progress',
  finishedQuestIds: [1],
  manualOverrides: { 2: true },
  updatedAt: c,
  capturedAt: a,
}
const history = [
  { uid: '42', key: 'old', capturedAt: a },
  { uid: '42', key: 'new', capturedAt: b },
  { uid: '77', key: 'other', capturedAt: c },
]

test('each UID keeps independent capture and manual edit times across refreshes', () => {
  const index = indexAccounts(
    [{ key: 'uid:42', capturedAt: c }],
    history,
    new Map([['uid:42', progress]]),
    {},
  )
  const account = index['uid:42']
  assert.equal(account.achievements?.capturedAt, c)
  assert.deepEqual(account.quests, { capturedAt: a, updatedAt: c })
  assert.deepEqual(account.chests, { key: 'new', capturedAt: b })
  assert.deepEqual(account.exploration, { key: 'new', capturedAt: b })
  assert.equal(index['uid:77'].exploration?.capturedAt, c)
  const afterDelete = indexAccounts([], history, undefined, index)
  assert.deepEqual(afterDelete['uid:42'].quests, account.quests)
  assert.equal(afterDelete['uid:42'].achievements, undefined)
  assert.deepEqual(archiveList(afterDelete, 'achievements'), [])
  assert.deepEqual(archiveList(afterDelete, 'quests'), [
    { key: 'uid:42', uid: '42', capturedAt: c },
  ])
  assert.equal(activeAccount(afterDelete, 'uid:42', 'achievements'), 'default')
  assert.equal(activeAccount(afterDelete, 'uid:42', 'quests'), 'uid:42')
})

test('removing quest progress keeps its achievement account and drops quest-only accounts', () => {
  const first = indexAccounts([], [], new Map([['uid:42', progress]]), {})
  const next = indexAccounts([{ key: 'uid:99', capturedAt: a }], [], new Map(), first)
  assert.equal(next['uid:42'], undefined)
  assert.deepEqual(archiveList(next, 'quests'), [
    { key: 'uid:99', uid: '99', capturedAt: undefined },
  ])
  assert.equal(activeAccount(next, 'uid:99', 'quests'), 'uid:99')
})
