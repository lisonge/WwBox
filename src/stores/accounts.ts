import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { useMemo } from 'react'
import {
  activeAccount,
  archiveList,
  indexAccounts,
  questTimes,
  type AccountIndex,
  type Section,
} from '#src/core/accounts/index.ts'
import { defaultArchiveKey, uidOf } from '#src/core/accounts/identity.ts'
import { readArchives, editArchive } from '#src/core/archives/achievements.ts'
import { readCaptureHistory } from '#src/core/archives/extras.ts'
import { setActiveArchive } from '#src/platform/browser/database.ts'
import type { QuestFile } from '#src/core/accounts/quests.ts'
import type { readQuestFiles } from '#src/core/archives/quests.ts'

type Snapshot = Awaited<ReturnType<typeof readArchives>>
type QuestFiles = Awaited<ReturnType<typeof readQuestFiles>>

interface Accounts {
  index: AccountIndex
  selectedKey: string
  loadAchievements(select?: string): Promise<Snapshot>
  editAchievements: typeof editArchive
  loadQuests(
    select?: string,
  ): Promise<
    Pick<Snapshot, 'raw' | 'activeKey'> & { file?: QuestFile; catalog: QuestFiles['catalog'] }
  >
  questSaved(key: string, file: QuestFile): void
}

export const useAccountsStore = create<Accounts>()(
  immer((set, get) => ({
    index: {},
    selectedKey: defaultArchiveKey,
    async loadAchievements(select) {
      const [snapshot, history] = await Promise.all([readArchives(select), readCaptureHistory()])
      const index = indexAccounts(snapshot.archives, history, undefined, get().index)
      set({ index, selectedKey: snapshot.selectedKey ?? defaultArchiveKey })
      return snapshot
    },
    async editAchievements(key, edit) {
      const snapshot = await editArchive(key, edit)
      set((state) => {
        const account = (state.index[key] ??= { key, uid: uidOf(key) })
        account.achievements = {
          capturedAt: snapshot.archives.find((a) => a.key === key)!.capturedAt,
        }
        state.selectedKey = snapshot.selectedKey ?? defaultArchiveKey
      })
      return snapshot
    },
    async loadQuests(select) {
      const { readQuestFiles } = await import('#src/core/archives/quests.ts')
      if (select !== undefined) await setActiveArchive(select)
      const [snapshot, history, { snapshots, catalog }] = await Promise.all([
        readArchives(),
        readCaptureHistory(),
        readQuestFiles(),
      ])
      const index = indexAccounts(snapshot.archives, history, snapshots, get().index)
      const selectedKey = snapshot.selectedKey ?? defaultArchiveKey
      const activeKey = activeAccount(index, selectedKey, 'quests')
      set({ index, selectedKey })
      return {
        catalog,
        activeKey,
        file: snapshots.get(activeKey),
        raw: activeKey === snapshot.activeKey ? snapshot.raw : undefined,
      }
    },
    questSaved(key, file) {
      set((state) => {
        const account = (state.index[key] ??= { key, uid: file.uid })
        account.quests = questTimes(file)
      })
    },
  })),
)

export function useArchiveList(section: Section) {
  const index = useAccountsStore((s) => s.index)
  return useMemo(() => archiveList(index, section), [index, section])
}
