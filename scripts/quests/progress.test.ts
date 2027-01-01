import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeQuestShare, encodeQuestShare } from '#src/core/share/quests.ts'
import { markQuest, parseQuestArchive, questIds, rawProgress } from '#src/core/accounts/quests.ts'
import type { Quest } from '../../build/quest-catalog.ts'

const group = { id: 1, requiredIds: [1, 2], alternativeIds: [3, 4] } as Quest
const file = {
  schemaVersion: 2,
  kind: 'quest-progress',
  uid: '123',
  manualOverrides: {},
  finishedQuestIds: [1, 2, 4, 99],
} as const

test('only complete groups with a matching branch count, and unlisted raw IDs survive', () => {
  const parsed = parseQuestArchive(file, [1])
  assert.deepEqual(parsed, file)
  assert.deepEqual(questIds(parsed, [group]), [1])
  for (const ids of [[1, 2], [1, 3, 4], [4]])
    assert.deepEqual(questIds({ ...file, finishedQuestIds: ids }, [group]), [])
  assert.throws(() => parseQuestArchive({ ...file, finishedQuestIds: [1, 1] }, [1]))
  const off = markQuest(parsed, group, false)
  assert.deepEqual(questIds(off, [group]), [])
  assert.deepEqual(rawProgress(off).finishedQuestIds, file.finishedQuestIds)
  assert.deepEqual(rawProgress(markQuest(off, group, true)).manualOverrides, {})
})
test('checklists and shares use only the current catalog', () => {
  const checklist = { schemaVersion: 1, kind: 'quest-progress', uid: null, ids: [1] } as const
  const parsed = parseQuestArchive(checklist, [1, 2])
  assert(parsed.schemaVersion === 1)
  const token = '1.' + encodeQuestShare(parsed, [1, 2])
  assert.deepEqual(decodeQuestShare(token, [1, 2]), checklist)
  assert.throws(() => decodeQuestShare(token, [1, 2, 3]))
  assert.throws(() => parseQuestArchive(checklist, [2]))
  assert.deepEqual(rawProgress(parsed).manualOverrides, { 1: true })
  assert.deepEqual(rawProgress(parsed).finishedQuestIds, [])
})
