import type { OlderCapture } from '#src/core/capture/quests.ts'
import { useAccountsStore } from '#src/stores/accounts.ts'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'
import { z } from 'zod'
import {
  archiveLayoutSchema,
  initialLayout,
  createArchiveStore,
  type ArchivePage,
} from '#src/stores/page-persistence.ts'
import { shallow } from 'zustand/vanilla/shallow'
import { defaultArchiveKey, archiveKey } from '#src/core/accounts/identity.ts'
import { deleteArchive } from '#src/core/archives/achievements.ts'
import { deleteQuestArchive, writeQuestProgress } from '#src/core/archives/quests.ts'
import { tr } from '#src/i18n/index.ts'
import { completionStatus, parseAccount } from '#src/core/accounts/achievements.ts'
import { wMessage } from '#src/stores/message.ts'
import { createShareDialog } from '#src/stores/share-link.ts'
import { loadQuestCatalog } from '#src/core/catalog/quests.ts'
import { decodeQuestShare, encodeQuestShare } from '#src/core/share/quests.ts'
import { type QuestFile, type QuestArchive, questIds } from '#src/core/accounts/quests.ts'

const viewSchema = archiveLayoutSchema.extend({
  filters: z.object({
    hideCompleted: z.boolean(),
    query: z.string(),
    stars: z.boolean(),
    kind: z.string(),
    versions: z.array(z.string()),
  }),
  collapsedGroups: z.array(z.string()),
})
export type QuestFilters = z.infer<typeof viewSchema>['filters']
const defaults: QuestFilters = {
  hideCompleted: true,
  query: '',
  stars: false,
  kind: '',
  versions: [],
}
interface State extends ArchivePage {
  ids: number[]
  hiddenCompletedIds: number[]
  completedAchievements: number[]
  catalog?: Awaited<ReturnType<typeof loadQuestCatalog>>
  busy: boolean
  view: z.infer<typeof viewSchema>
  toggleGroup(key: string): void
  update(patch: Partial<QuestFilters>): void
  clearFilters(): void
  load(select?: string, options?: { signal?: AbortSignal; resetPosition?: boolean }): Promise<void>
  toggle(id: number): Promise<void>
  pending?: QuestArchive
  captureOpen: boolean
  setCaptureOpen(open: boolean): void
  capturing: boolean
  olderCapture?: OlderCapture
  cancelOverwrite(): void
  captureLocal(replace?: boolean): Promise<void>
  file?: QuestFile
  importShare(token: string): Promise<void>
  saveImport(data: QuestArchive, replace?: boolean): Promise<void>
  cancelImport(): void
  deleteProgress(): Promise<void>
}

function snapshot({ activeKey, ids }: State): QuestArchive {
  const current = useAccountsStore.getState().index[activeKey]
  return {
    kind: 'quest-progress',
    schemaVersion: 1,
    uid: current?.uid ?? null,
    updatedAt: current?.quests?.updatedAt,
    ids,
  }
}

const pendingEdits: { id: number; complete: boolean }[] = []
let progressSave: Promise<void> | undefined

export async function flushQuestEdits() {
  await progressSave
}

async function readLocalCapture() {
  const { useDesktopStore } = await import('#src/stores/desktop.ts')
  if (!(await useDesktopStore.getState().saveGameSettings())) return
  const gamePath = useDesktopStore.getState().savedGamePath
  if (!gamePath) {
    wMessage.info(tr('desktop.gamePlaceholder'))
    return
  }
  const { host } = await import('#src/platform/bridge.ts')
  const capture = await host.questLocalRead({ gamePath })
  if (capture.status === 'ready') return capture
  wMessage.error(tr(`quests.capture.${capture.status}`))
}

export const useQuestStore = createArchiveStore<State>('quests', viewSchema, (set, get) => ({
  activeKey: defaultArchiveKey,
  ids: [],
  hiddenCompletedIds: [],
  completedAchievements: [],
  busy: false,
  captureOpen: false,
  capturing: false,
  revision: 0,
  view: { ...initialLayout, filters: defaults, collapsedGroups: [] },
  saveLayout: (patch) =>
    set((state) => {
      Object.assign(state.view, patch)
    }),
  toggleGroup(key) {
    set(({ view }) => {
      const index = view.collapsedGroups.indexOf(key)
      if (index < 0) view.collapsedGroups.push(key)
      else view.collapsedGroups.splice(index, 1)
    })
  },
  update(patch) {
    const {
      view: { filters },
      ids,
    } = get()
    const next = { ...filters, ...patch }
    if (shallow(filters.versions, next.versions)) next.versions = filters.versions
    if (shallow(filters, next)) return
    // As in the achievement viewer, only reapply completion filtering on a filter change.
    set((state) => {
      state.view.filters = next
      state.view.listPosition = null
      state.hiddenCompletedIds = ids
    })
  },
  clearFilters: () => get().update({ ...defaults, hideCompleted: false }),
  async load(select, { signal, resetPosition } = {}) {
    set({ busy: true })
    try {
      if (progressSave) await progressSave
      const { activeKey, raw, file, catalog } = await useAccountsStore.getState().loadQuests(select)
      const completedAchievements = raw
        ? parseAccount(raw)
            .achievements.filter(completionStatus)
            .map((a) => a.id)
        : []
      if (signal?.aborted) return
      const ids = file ? questIds(file, catalog.quests) : []
      set((state) => {
        if (
          select ||
          resetPosition ||
          (state.view.listPosition && state.view.listPosition.account !== activeKey)
        ) {
          state.view.listPosition = null
          state.revision++
        }
        state.activeKey = activeKey
        state.file = file
        state.ids = ids
        state.hiddenCompletedIds = ids
        state.completedAchievements = completedAchievements
        state.catalog = catalog
        state.busy = false
      })
    } catch {
      if (signal?.aborted) return
      set({ busy: false, catalog: undefined })
      wMessage.error(tr(select ? 'ui.switchError' : 'ui.readError'))
    }
  },
  async toggle(id) {
    const { activeKey, ids, busy, catalog } = get()
    if (busy || !catalog || useCaptureStore.getState().running) return
    const { quests } = catalog
    const complete = !ids.includes(id)
    pendingEdits.push({ id, complete })
    set({ ids: complete ? [...ids, id] : ids.filter((key) => key !== id) })
    progressSave ??= saveEdits()
    await progressSave

    async function saveEdits() {
      try {
        while (pendingEdits.length) {
          const edit = pendingEdits.shift()!
          const { file: saved } = await writeQuestProgress(activeKey, edit).catch(() => {
            wMessage.error(tr('ui.storageSaveError'))
            return { file: null }
          })

          // Keep later clicks visible while reconciling with the committed archive.
          const file = saved ?? get().file
          const done = new Set(file ? questIds(file, quests) : [])
          for (const { id, complete } of pendingEdits) {
            if (complete) done.add(id)
            else done.delete(id)
          }
          const current = get().ids
          const changed = current.length !== done.size || current.some((id) => !done.has(id))
          set((state) => {
            if (changed) state.ids = [...done]
            if (!saved) {
              if (!done.has(edit.id))
                state.hiddenCompletedIds = state.hiddenCompletedIds.filter((id) => id !== edit.id)
              return
            }
            state.file = saved
          })
          if (saved) useAccountsStore.getState().questSaved(activeKey, saved)
        }
      } finally {
        progressSave = undefined
      }
    }
  },
  async importShare(token) {
    try {
      await get().saveImport(decodeQuestShare(token, (await loadQuestCatalog()).index))
    } catch {
      wMessage.error(tr('quests.invalid'))
    }
  },
  cancelImport: () => set({ pending: undefined }),
  setCaptureOpen: (captureOpen) => set({ captureOpen, olderCapture: undefined }),
  cancelOverwrite: () => set({ olderCapture: undefined }),
  async captureLocal(replace = false) {
    if (get().busy || get().capturing || useCaptureStore.getState().running) return
    set({ busy: true, capturing: true })
    try {
      if (progressSave) await progressSave
      const capture = replace ? get().olderCapture?.capture : await readLocalCapture()
      if (!capture) return
      const key = archiveKey(capture.uid)
      const { older } = await writeQuestProgress(key, { capture, replace })
      if (older) {
        set({ olderCapture: older })
        return
      }
      set({ olderCapture: undefined })
      await get().load(key)
      if (get().catalog) {
        set({ captureOpen: false })
        wMessage.success(tr('quests.capture.saved', { uid: capture.uid }))
      }
    } catch (error) {
      wMessage.error(error instanceof Error ? error.message : tr('ui.storageSaveError'))
    } finally {
      set({ busy: false, capturing: false })
    }
  },
  async saveImport(data, replace = false) {
    if (useCaptureStore.getState().running) return
    set({ busy: true })
    try {
      if (progressSave) await progressSave
      const { file: saved } = await writeQuestProgress(archiveKey(data.uid), {
        data,
        replace,
      })
      if (!saved) {
        set({ pending: data })
        return
      }
      set({ pending: undefined })
      await get().load(undefined, { resetPosition: true })
      wMessage.success(tr('quests.imported'))
    } catch {
      wMessage.error(tr('ui.storageSaveError'))
    } finally {
      set({ busy: false })
    }
  },
  async deleteProgress() {
    const { activeKey, busy } = get()
    if (busy || useCaptureStore.getState().running) return
    set({ busy: true })
    try {
      if (progressSave) await progressSave
      await deleteQuestArchive(activeKey)
      // An account can appear in the quest picker through its achievements
      // archive alone. Deleting only the (absent) quest archive would report
      // success yet leave the entry listed forever, so remove the achievements
      // archive too when no quest data backs the account.
      if (
        activeKey !== defaultArchiveKey &&
        !useAccountsStore.getState().index[activeKey]?.quests
      ) {
        await deleteArchive(activeKey)
      }
      await get().load(undefined, { resetPosition: true })
      wMessage.success(
        tr(activeKey === defaultArchiveKey ? 'quests.cleared' : 'common.archiveDeleted'),
      )
    } catch {
      wMessage.error(tr('common.deleteArchiveError'))
    } finally {
      set({ busy: false })
    }
  },
}))

export const useQuestShare = createShareDialog(
  '/quest',
  () => {
    const state = useQuestStore.getState()
    if (state.catalog) return encodeQuestShare(snapshot(state), state.catalog.index)
  },
  'quests.invalid',
)
