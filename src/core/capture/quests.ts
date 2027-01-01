import type { QuestCatalog } from '#root/build/quest-catalog.ts'
import type { LocalQuests } from '#src/platform/generated/bindings.ts'
import { uidOf } from '#src/core/accounts/identity.ts'
import { markQuest, questIds, rawProgress, type QuestFile } from '#src/core/accounts/quests.ts'

type QuestCapture = Extract<LocalQuests, { status: 'ready' }>
export type OlderCapture = {
  capture: QuestCapture
  existingAt: string
  existingCount: number
  incomingCount: number
}
export type Edit =
  | { capture: QuestCapture; replace: boolean }
  | { id: number; complete: boolean }
  | { data: QuestFile; replace: boolean }
export type EditResult = { file: QuestFile | null; older?: OlderCapture }

export function applyEdit(
  key: string,
  previous: QuestFile | undefined,
  edit: Edit,
  catalog: Pick<QuestCatalog, 'quests'>,
): EditResult {
  if ('capture' in edit) {
    const { uid, capturedAt, finishedQuestIds } = edit.capture
    const prior = previous && rawProgress(previous)
    // Keep manual completions, drop manual unchecks.
    const manual = prior?.manualOverrides ?? {}
    const file: QuestFile = {
      kind: 'quest-progress',
      schemaVersion: 2,
      uid,
      capturedAt,
      updatedAt: capturedAt,
      finishedQuestIds,
      manualOverrides: Object.fromEntries(Object.entries(manual).filter(([, done]) => done)),
    }
    if (
      !edit.replace &&
      prior?.capturedAt &&
      Date.parse(capturedAt) < Date.parse(prior.capturedAt)
    ) {
      return {
        file: null,
        older: {
          capture: edit.capture,
          existingAt: prior.capturedAt,
          existingCount: questIds(prior, catalog.quests).length,
          incomingCount: questIds(file, catalog.quests).length,
        },
      }
    }
    return { file }
  }
  if ('id' in edit) {
    const data: QuestFile = previous ?? {
      kind: 'quest-progress',
      schemaVersion: 1,
      uid: uidOf(key),
      ids: [],
    }
    return {
      file: markQuest(
        data,
        catalog.quests.find((q) => q.id === edit.id)!,
        edit.complete,
      ),
    }
  }
  if (
    !edit.replace &&
    previous &&
    (previous.schemaVersion === 1
      ? previous.ids.length
      : previous.finishedQuestIds.length || Object.keys(previous.manualOverrides).length)
  )
    return { file: null }
  return { file: { ...edit.data, updatedAt: edit.data.updatedAt ?? new Date().toISOString() } }
}
