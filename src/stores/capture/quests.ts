import { archiveKey } from '#src/core/accounts/identity.ts'
import { writeQuestProgress } from '#src/core/archives/quests.ts'
import type { OlderCapture } from '#src/core/capture/quests.ts'
import { tr } from '#src/i18n/index.ts'
import { host } from '#src/platform/bridge.ts'
import type { GamePathRequest } from '#src/platform/generated/bindings.ts'
import { wMessage } from '../message.ts'
import { useQuestStore, flushQuestEdits } from '../quests/viewer.ts'

export type PendingQuest = OlderCapture & { section: 'quests' }

export async function captureQuests(
  source: GamePathRequest | PendingQuest,
): Promise<PendingQuest | 'saved' | undefined> {
  if (useQuestStore.getState().busy) return
  await flushQuestEdits()
  const replace = 'capture' in source
  const capture = replace
    ? source.capture
    : await host.questLocalRead({ gamePath: source.gamePath })
  if (capture.status !== 'ready') {
    wMessage.error(tr(`quests.capture.${capture.status}`))
    return
  }
  const key = archiveKey(capture.uid)
  const { older } = await writeQuestProgress(key, { capture, replace })
  if (older) return { section: 'quests', ...older }
  await useQuestStore.getState().load(key)
  if (!useQuestStore.getState().catalog) return
  wMessage.success(tr('quests.capture.saved', { uid: capture.uid }))
  return 'saved'
}
