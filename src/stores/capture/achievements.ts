import type { AccountData } from '#src/core/accounts/achievements.ts'
import { saveArchive } from '#src/core/archives/achievements.ts'
import { saveExtras } from '#src/core/archives/extras.ts'
import { loadCatalog } from '#src/core/catalog/achievements.ts'
import {
  accountFromCapture,
  parseNetworkCapture,
  type NetworkCaptureData,
} from '#src/core/capture/network.ts'
import { tr } from '#src/i18n/index.ts'
import { isTauri } from '#src/lib/environment.ts'
import { host } from '#src/platform/bridge.ts'
import type { GamePathRequest } from '#src/platform/generated/bindings.ts'
import { useViewerStore, flushAchievementEdits } from '../achievements/viewer.ts'
import { wMessage } from '../message.ts'

export type PendingAchievement = {
  section: 'achievements'
  existingTime: string
  data: AccountData
  capture: NetworkCaptureData
}

async function readNetwork({ gamePath }: GamePathRequest) {
  if (!isTauri) throw new Error(tr('common.previewOnly'))
  const capture = parseNetworkCapture(await host.achievementNetworkRead({ gamePath }))
  return { data: accountFromCapture(capture, await loadCatalog()), capture }
}

export async function captureAchievements(
  source: GamePathRequest | PendingAchievement,
): Promise<PendingAchievement | 'saved'> {
  const { data, capture } = 'gamePath' in source ? await readNetwork(source) : source
  await flushAchievementEdits()
  const { conflict } = await saveArchive(
    data,
    'existingTime' in source ? source.existingTime : undefined,
  )
  if (conflict) return { section: 'achievements', data, capture, existingTime: conflict }
  await saveExtras(capture)
  await useViewerStore.getState().refreshArchives({ resetPosition: true })
  wMessage.success(tr('capture.saved'))
  return 'saved'
}
