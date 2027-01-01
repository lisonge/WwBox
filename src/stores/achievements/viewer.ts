import { selectCapturedArchive } from '#src/features/achievements/lib/archives.ts'
import { useAccountsStore } from '#src/stores/accounts.ts'
import { tr } from '#src/i18n/index.ts'
import { parseAccount } from '#src/core/accounts/achievements.ts'
import { createAchievementView } from '#src/core/catalog/model.ts'
import {
  archiveLayoutSchema,
  initialLayout,
  createArchiveStore,
  type ArchivePage,
} from '../page-persistence.ts'
import { z } from 'zod'
import { deleteArchive, saveArchive } from '#src/core/archives/achievements.ts'
import { getLoadedCatalog, loadCatalog, loadAccount } from '#src/core/catalog/achievements.ts'
import {
  exportPayload,
  parseAccountView,
  editAchievement,
  getExclusiveAchievements,
  isFinished,
  type AchievementView,
} from '#src/core/accounts/achievement-view.ts'
import { wMessage } from '#src/stores/message.ts'
import {
  equalViewerFilters,
  type ViewerFilters,
} from '#src/features/achievements/lib/viewer-filters.ts'
import { useCaptureStore } from './capture.ts'
import { decodeV1, sharedArchive } from '#src/core/share/achievements.ts'
import { parseShareToken } from '#src/core/share/link.ts'

import { archiveKey, defaultArchiveKey } from '#src/core/accounts/identity.ts'

const initialFilters: ViewerFilters = {
  query: '',
  category: null,
  group: null,
  hideCompleted: true,
  visibility: 'all',
  versions: [],
}
const viewSchema = archiveLayoutSchema.extend({
  filters: z.object({
    query: z.string(),
    category: z.number().nullable(),
    group: z.number().nullable(),
    hideCompleted: z.boolean(),
    visibility: z.enum(['all', 'hidden', 'normal', 'visible', 'invisible']),
    versions: z.array(z.string()),
  }),
})

interface ViewerStore extends ArchivePage {
  view: z.infer<typeof viewSchema>
  data: AchievementView | null
  pendingImport: { data: AchievementView; existingTime: string } | null
  busy: boolean
  hiddenCompletedIds?: ReadonlySet<number>
  update(patch: Partial<ViewerFilters>): void
  selectScope(category: number | null, group?: number | null): void
  refreshArchives(options?: {
    signal?: AbortSignal
    resetPosition?: boolean
    select?: string
  }): Promise<void>
  acceptCapture(uid: string): Promise<void>
  saveShare(data: AchievementView, approvedTime?: string): Promise<void>
  importShare(token: string, signal: AbortSignal): Promise<void>
  confirmImport(accept: boolean): Promise<void>
  switchAccount(id: string): Promise<void>
  deleteAccount(key: string): Promise<void>
  setAchievementCompleted(id: number, completed: boolean): Promise<void>
  load(signal?: AbortSignal): Promise<void>
}
let initialLoad: AbortSignal | undefined
type CompletionEdit = {
  id: number
  completed: boolean
  exclusive?: { ids: readonly number[]; replace: boolean }
}
const completionQueue: CompletionEdit[] = []
let completionSave: Promise<void> | undefined
export async function flushAchievementEdits() {
  await completionSave
}

function applyCompletion(data: AchievementView, { id, completed, exclusive }: CompletionEdit) {
  return editAchievement(data, id, completed, getLoadedCatalog(), exclusive)
}

function getCompletedIds(data: AchievementView | null) {
  return new Set(data?.achievements.filter(isFinished).map((item) => item.id))
}

export const useViewerStore = createArchiveStore<ViewerStore>(
  'achievements',
  viewSchema,
  (set, get) => ({
    data: null,
    activeKey: defaultArchiveKey,
    pendingImport: null,
    busy: true,
    view: { ...initialLayout, filters: initialFilters },
    saveLayout: (patch) =>
      set((state) => {
        Object.assign(state.view, patch)
      }),
    revision: 0,
    selectScope: (category, group = null) => {
      const { filters } = get().view
      const selected = filters.category === category && filters.group === group
      get().update({ category: selected ? null : category, group: selected ? null : group })
    },
    update: (patch) => {
      const {
        data,
        view: { filters },
      } = get()
      const nextFilters = { ...filters, ...patch }
      if (equalViewerFilters(filters, nextFilters)) return
      set((state) => {
        state.view.filters = nextFilters
        state.view.listPosition = null
        // Apply the current completion states only when the user filters the list.
        state.hiddenCompletedIds = state.view.filters.hideCompleted
          ? getCompletedIds(data)
          : undefined
      })
    },
    async refreshArchives({ signal, resetPosition = false, select } = {}) {
      const current = () => !signal || (!signal.aborted && initialLoad === signal)
      const [snapshot, catalog] = await Promise.allSettled([
        useAccountsStore.getState().loadAchievements(select),
        loadCatalog(),
      ])
      if (!current()) return
      if (snapshot.status === 'rejected') throw snapshot.reason
      const { activeKey, raw } = snapshot.value
      if (catalog.status === 'rejected') {
        // Keep the account picker available even when the catalog is offline.
        set({ activeKey, data: null })
        throw catalog.reason
      }
      const next = createAchievementView(
        catalog.value,
        raw === undefined ? null : parseAccount(raw),
      )
      set((state) => {
        state.activeKey = activeKey
        state.data = next
        if (
          resetPosition ||
          select ||
          (state.view.listPosition && state.view.listPosition.account !== activeKey)
        ) {
          state.view.listPosition = null
          state.revision++
        }
        state.hiddenCompletedIds = state.view.filters.hideCompleted
          ? getCompletedIds(next)
          : undefined
      })
    },
    async acceptCapture(uid) {
      if (completionSave) await completionSave
      await selectCapturedArchive(uid)
      await get().refreshArchives({ resetPosition: true })
    },
    async saveShare(data, approvedTime) {
      if (useCaptureStore.getState().running) return
      const { conflict } = await saveArchive(exportPayload(data), approvedTime, true)
      if (conflict) {
        set({ pendingImport: { data, existingTime: conflict } })
        return
      }
      set((state) => {
        state.pendingImport = null
        state.view.listPosition = null
      })
      // The initial share redirect loads the archive. Confirmation happens on the viewer page.
      if (approvedTime) await get().refreshArchives({ resetPosition: true })
      wMessage.success(tr('ui.importSuccess'))
    },
    async importShare(token, signal) {
      const share = parseShareToken(token)
      if (!share) {
        wMessage.error(tr('ui.shareInvalid'))
        return
      }
      if (share.version !== '1') {
        wMessage.error(tr('ui.shareUnsupported'))
        return
      }
      try {
        if (completionSave) await completionSave
        const catalog = await loadCatalog()
        if (signal.aborted) return
        let snapshot
        try {
          snapshot = decodeV1(catalog, share.payload)
        } catch {
          wMessage.error(tr('ui.shareInvalid'))
          return
        }
        if (!snapshot) {
          wMessage.error(tr('ui.shareUnsupported'))
          return
        }
        await get().saveShare(sharedArchive(catalog, snapshot))
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : tr('ui.importError'))
      }
    },
    async confirmImport(accept) {
      const { pendingImport, busy } = get()
      if (!pendingImport || busy) return
      if (!accept) {
        set({ pendingImport: null })
        return
      }
      set({ busy: true })
      try {
        await get().saveShare(pendingImport.data, pendingImport.existingTime)
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : tr('ui.importError'))
      } finally {
        set({ busy: false })
      }
    },
    async switchAccount(id) {
      const { activeKey, busy, pendingImport } = get()
      if (id === activeKey || busy || pendingImport) return
      set({ busy: true })
      try {
        if (completionSave) await completionSave
        await get().refreshArchives({ select: id })
      } catch {
        wMessage.error(tr('ui.switchError'))
      } finally {
        set({ busy: false })
      }
    },
    async deleteAccount(key) {
      if (useCaptureStore.getState().running) return
      const { data, activeKey, busy, pendingImport } = get()
      if (!data || key !== activeKey || busy || pendingImport) return
      set({ busy: true })
      try {
        if (completionSave) await completionSave
        await deleteArchive(activeKey)
        await get().refreshArchives({ resetPosition: true })
        wMessage.success(tr('common.archiveDeleted'))
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : tr('common.deleteArchiveError'))
      } finally {
        set({ busy: false })
      }
    },
    async setAchievementCompleted(id, completed) {
      if (useCaptureStore.getState().running) return
      const { data, activeKey, busy, pendingImport } = get()
      if (!data || activeKey !== archiveKey(data.uid) || busy || pendingImport) return
      const ids = getExclusiveAchievements(data.achievements)
        .get(id)
        ?.map((item) => item.id)
      const edit: CompletionEdit = {
        id,
        completed,
        exclusive: ids ? { ids, replace: true } : undefined,
      }
      const optimistic = applyCompletion(data, edit)
      if (optimistic === data) return

      completionQueue.push(edit)
      completionSave ??= Promise.resolve().then(() => saveCompletions(data))
      set({ data: optimistic })
      await completionSave

      async function saveCompletions(initial: AchievementView) {
        const applyEdits = (initial: AchievementView, edits: typeof completionQueue) =>
          edits.reduce(applyCompletion, initial)
        let committed = initial
        try {
          while (completionQueue.length) {
            const edits = completionQueue.splice(0)
            try {
              const { raw, activeKey: selected } = await useAccountsStore
                .getState()
                .editAchievements(activeKey, (stored) =>
                  exportPayload(
                    applyEdits(
                      stored ? parseAccountView(stored, getLoadedCatalog()) : committed,
                      edits,
                    ),
                  ),
                )
              const snapshot = {
                activeKey: selected,
                data: raw === undefined ? null : await loadAccount(raw),
              }
              if (snapshot.activeKey !== activeKey || !snapshot.data) {
                if (completionQueue.length) wMessage.error(tr('ui.storageSaveError'))
                completionQueue.length = 0
                set({
                  ...snapshot,
                  hiddenCompletedIds: get().view.filters.hideCompleted
                    ? getCompletedIds(snapshot.data)
                    : undefined,
                })
                return
              }
              committed = snapshot.data
              set({ data: applyEdits(committed, completionQueue) })
            } catch (error) {
              set({ data: applyEdits(committed, completionQueue) })
              wMessage.error(error instanceof Error ? error.message : tr('ui.storageSaveError'))
            }
          }
        } finally {
          completionSave = undefined
        }
      }
    },
    async load(signal = new AbortController().signal) {
      initialLoad = signal
      set({ busy: true })
      try {
        if (completionSave) await completionSave
        if (!signal.aborted) await get().refreshArchives({ signal })
      } catch (error) {
        if (!signal.aborted && initialLoad === signal)
          wMessage.error(error instanceof Error ? error.message : tr('ui.readError'))
      } finally {
        if (initialLoad === signal) {
          initialLoad = undefined
          set({ busy: false })
        }
      }
    },
  }),
)
