import { archiveKey, uidOf, defaultArchiveKey } from './identity.ts'
import type { QuestFile } from './quests.ts'
import type { CaptureEntry } from '#src/core/archives/extras.ts'

export type Account = {
  key: string
  uid: string | null
  achievements?: { capturedAt: string }
  quests?: { updatedAt?: string; capturedAt?: string }
  chests?: { capturedAt: string; key: string }
  exploration?: { capturedAt: string; key: string }
}

export type AccountIndex = Record<string, Account>
export type Section = 'achievements' | 'quests'

export function questTimes(file: QuestFile) {
  return {
    updatedAt: file.updatedAt,
    capturedAt: file.schemaVersion === 2 ? file.capturedAt : undefined,
  }
}

// Only load the quest catalog when opening quests. An achievement refresh keeps
// the last known quest metadata without manufacturing an achievement archive.
export function indexAccounts(
  achievements: { key: string; capturedAt: string }[],
  history: CaptureEntry[],
  quests: ReadonlyMap<string, QuestFile> | undefined,
  previous: AccountIndex,
) {
  const index: AccountIndex = {}
  const account = (key: string) => (index[key] ??= { key, uid: uidOf(key) })
  for (const { key, capturedAt } of achievements) account(key).achievements = { capturedAt }
  if (quests) {
    for (const [key, file] of quests) account(key).quests = questTimes(file)
  } else {
    for (const item of Object.values(previous))
      if (item.quests) account(item.key).quests = item.quests
  }
  for (const { uid, key, capturedAt } of history) {
    const item = account(archiveKey(uid))
    if (!item.chests || Date.parse(item.chests.capturedAt) < Date.parse(capturedAt)) {
      item.chests = { key, capturedAt }
      item.exploration = { key, capturedAt }
    }
  }
  return index
}

export function archiveList(index: AccountIndex, section: Section) {
  return Object.values(index)
    .filter((a) => a.achievements || (section === 'quests' && a.quests))
    .map(({ key, uid, achievements, quests }) => ({
      key,
      uid,
      capturedAt: section === 'quests' ? quests?.updatedAt : achievements?.capturedAt,
    }))
}

export function activeAccount(index: AccountIndex, selected: string | undefined, section: Section) {
  const item = selected && index[selected]
  return item && (item.achievements || (section === 'quests' && item.quests))
    ? item.key
    : defaultArchiveKey
}
