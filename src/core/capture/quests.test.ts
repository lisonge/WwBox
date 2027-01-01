import assert from 'node:assert/strict'
import test from 'node:test'
import { applyEdit } from './quests.ts'
import type { RawQuestArchive } from '#src/core/accounts/quests.ts'

test('recapture keeps manual completions, clears unchecks and compares the game timestamps', () => {
  const previous: RawQuestArchive = {
    uid: '123',
    kind: 'quest-progress',
    schemaVersion: 2,
    capturedAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-02-01T00:00:00Z',
    finishedQuestIds: [1],
    manualOverrides: { 2: true, 3: false },
  }
  const capture = {
    status: 'ready' as const,
    uid: '123',
    capturedAt: '2026-01-01T00:00:00Z',
    finishedQuestIds: [1, 3],
  }
  const apply = (replace: boolean, incoming = capture) =>
    applyEdit('uid:123', previous, { capture: incoming, replace }, { quests: [] })
  assert.equal(apply(false).older?.existingAt, previous.capturedAt)
  assert.equal(apply(false).file, null)
  assert.deepEqual(apply(true).file, {
    ...previous,
    manualOverrides: { 2: true },
    finishedQuestIds: [1, 3],
    capturedAt: capture.capturedAt,
    updatedAt: capture.capturedAt,
  })
  assert.ok(apply(false, { ...capture, capturedAt: '2026-01-03T00:00:00Z' }).file)
  assert.deepEqual(previous.manualOverrides, { 2: true, 3: false })
})
