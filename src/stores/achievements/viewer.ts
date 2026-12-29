import { tr } from '#src/i18n/index.ts'
import { createAchievementView } from '#src/features/achievements/lib/model.ts'
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { z } from 'zod'
import {
  acknowledge,
  parseTicket,
  receiveExport,
  type Ticket,
} from '#src/features/achievements/lib/handoff.ts'
import {
  archiveKey,
  defaultArchiveKey,
  deleteArchive,
  editArchive,
  exportArchive,
  readArchives,
  saveArchive,
  selectCapturedArchive,
} from '#src/features/achievements/lib/archives.ts'
import {
  getLoadedCatalog,
  loadCatalog,
  loadAccount,
} from '#src/features/achievements/lib/catalog.ts'
import {
  editAchievement,
  getExclusiveAchievements,
  isFinished,
  type AchievementView,
} from '#src/features/achievements/lib/data.ts'
import { wMessage } from '#src/stores/message.ts'
import {
  equalViewerFilters,
  type ViewerFilters,
} from '#src/features/achievements/lib/viewer-filters.ts'
import { useCaptureStore } from './capture.ts'
import { decodeV1, sharedArchive } from '#src/features/achievements/share/v1.ts'
import { parseShareToken } from '#src/lib/share.ts'

const initialFilters: ViewerFilters = {
  query: '',
  category: null,
  group: null,
  hideCompleted: false,
  visibility: 'all',
  versions: [],
}
const persistentFiltersKey = 'wwbox-achievements-filters'
const sessionFiltersKey = 'wwbox-achievements-session-filters'
const persistentFiltersSchema = z.object({
  hideCompleted: z.boolean(),
  visibility: z.enum(['all', 'hidden', 'normal', 'visible', 'invisible']),
})
const sessionFiltersSchema = z.object({ query: z.string(), versions: z.array(z.string()) })

function readFilterStorage<T>(storage: () => Storage, key: string, schema: z.ZodType<T>) {
  try {
    return schema.parse(JSON.parse(storage().getItem(key) ?? 'null'))
  } catch {
    return undefined
  }
}

function writeFilterStorage(storage: () => Storage, key: string, value: object | null) {
  try {
    if (value === null) storage().removeItem(key)
    else storage().setItem(key, JSON.stringify(value))
  } catch {
    // Keep the current filters usable when browser storage is unavailable.
  }
}

interface ViewerStore {
  ticket: ReturnType<typeof parseTicket>
  receipt: string | null
  receiving: boolean
  data: AchievementView | null
  archives: Awaited<ReturnType<typeof readArchives>>['archives']
  activeKey: string
  pendingImport: (ArchiveImport & { existingTime: string }) | null
  busy: boolean
  filters: ViewerFilters
  hiddenCompletedIds?: ReadonlySet<number>
  revision: number
  update(patch: Partial<ViewerFilters>): void
  selectScope(category: number | null, group?: number | null): void
  refreshArchives(options?: {
    signal?: AbortSignal
    reset?: boolean
    select?: string
  }): Promise<void>
  saveImport(input: ArchiveImport, approvedTime?: string): Promise<void>
  acceptCapture(uid: string): Promise<void>
  importFile(file?: File): Promise<void>
  importShare(token: string, signal: AbortSignal): Promise<void>
  confirmImport(accept: boolean): Promise<void>
  receive(): Promise<void>
  cancelReceive(): void
  finishReceive(ticket: Ticket, receipt: string): Promise<void>
  switchAccount(id: string): Promise<void>
  deleteAccount(key: string): Promise<void>
  setAchievementCompleted(id: number, completed: boolean): Promise<void>
  download(): Promise<void>
  connect(): () => void
}
type ArchiveImport =
  | { data: AchievementView; ticket?: never; fromShare?: boolean }
  | { data: AchievementView; ticket: Ticket; transferId: string; fromShare?: never }
let initialLoad: AbortController | undefined
type CompletionEdit = {
  id: number
  completed: boolean
  exclusive?: { ids: readonly number[]; replace: boolean }
}
const completionQueue: CompletionEdit[] = []
let completionSave: Promise<void> | undefined

function applyCompletion(data: AchievementView, { id, completed, exclusive }: CompletionEdit) {
  return editAchievement(data, id, completed, getLoadedCatalog(), exclusive)
}

function getCompletedIds(data: AchievementView | null) {
  return new Set(data?.achievements.filter(isFinished).map((item) => item.id))
}

export const useViewerStore = create<ViewerStore>()(
  immer((set, get) => ({
    ticket: null,
    receipt: null,
    receiving: false,
    data: null,
    archives: [],
    activeKey: defaultArchiveKey,
    pendingImport: null,
    busy: true,
    filters: {
      ...initialFilters,
      ...readFilterStorage(() => localStorage, persistentFiltersKey, persistentFiltersSchema),
      ...readFilterStorage(() => sessionStorage, sessionFiltersKey, sessionFiltersSchema),
    },
    revision: 0,
    selectScope: (category, group = null) => {
      const { filters } = get()
      const selected = filters.category === category && filters.group === group
      get().update({ category: selected ? null : category, group: selected ? null : group })
    },
    update: (patch) => {
      const { data, filters } = get()
      const nextFilters = { ...filters, ...patch }
      if (equalViewerFilters(filters, nextFilters)) return
      set((state) => {
        state.filters = nextFilters
        // Apply the current completion states only when the user filters the list.
        state.hiddenCompletedIds = state.filters.hideCompleted ? getCompletedIds(data) : undefined
      })
      const { hideCompleted, visibility, query, versions } = get().filters
      if (patch.hideCompleted !== undefined || patch.visibility !== undefined)
        writeFilterStorage(
          () => localStorage,
          persistentFiltersKey,
          hideCompleted || visibility !== 'all' ? { hideCompleted, visibility } : null,
        )
      if (patch.query !== undefined || patch.versions !== undefined)
        writeFilterStorage(
          () => sessionStorage,
          sessionFiltersKey,
          query || versions.length ? { query, versions } : null,
        )
    },
    async refreshArchives({ signal, reset = true, select } = {}) {
      const current = () => !signal || (!signal.aborted && initialLoad?.signal === signal)
      const { archives, activeKey, raw } = await readArchives(select)
      if (!current()) return
      if (raw === undefined) {
        // Keep the archive selection usable even if the static catalog is temporarily unavailable.
        set({ archives, activeKey, data: null })
      }
      const next =
        raw === undefined ? createAchievementView(await loadCatalog()) : await loadAccount(raw)
      if (!current()) return
      set((state) => {
        state.archives = archives
        state.activeKey = activeKey
        state.data = next
        if (reset) {
          state.revision++
          state.filters.category = null
          state.filters.group = null
          state.hiddenCompletedIds = state.filters.hideCompleted ? getCompletedIds(next) : undefined
        }
      })
    },
    async acceptCapture(uid) {
      if (completionSave) await completionSave
      await selectCapturedArchive(uid)
      await get().refreshArchives()
    },
    async saveImport(input, approvedTime) {
      if (useCaptureStore.getState().running) return
      if (input.ticket && input.ticket !== get().ticket) return
      const { conflict } = await saveArchive(input.data, approvedTime, input.fromShare)
      if (conflict) {
        if (!input.ticket || input.ticket === get().ticket)
          set({ pendingImport: { ...input, existingTime: conflict } })
        return
      }
      set({ pendingImport: null })
      if (input.ticket && input.ticket === get().ticket) set({ receipt: input.transferId })
      // A share link redirects to the viewer, which loads the selected archive on mount.
      if (!input.fromShare || approvedTime) await get().refreshArchives()
      wMessage.success(tr('ui.importSuccess'))
      if (input.ticket) await get().finishReceive(input.ticket, input.transferId)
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
        await get().saveImport({ data: sharedArchive(catalog, snapshot), fromShare: true })
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : tr('ui.importError'))
      }
    },
    async importFile(file) {
      if (!file || get().receiving || get().pendingImport || (get().busy && !initialLoad)) return
      const starting = initialLoad
      initialLoad = undefined
      set({ busy: true })
      try {
        if (completionSave) await completionSave
        if (file.size > 32 * 1024 * 1024) throw new Error(tr('ui.fileTooLarge'))
        const imported = await loadAccount(JSON.parse((await file.text()).replace(/^\uFEFF/, '')))
        await get().saveImport({ data: imported })
      } catch (error) {
        wMessage.error(
          error instanceof SyntaxError
            ? tr('ui.jsonError')
            : error instanceof Error
              ? error.message
              : tr('ui.importError'),
        )
        if (starting && !get().data)
          await get()
            .refreshArchives()
            .catch(() => undefined)
      } finally {
        set({ busy: false })
      }
    },
    async confirmImport(accept) {
      const { pendingImport, busy, receiving } = get()
      if (!pendingImport || busy || receiving) return
      if (!accept) {
        set({ pendingImport: null })
        if (pendingImport.ticket && pendingImport.ticket === get().ticket) get().cancelReceive()
        return
      }
      set({ busy: true })
      try {
        await get().saveImport(pendingImport, pendingImport.existingTime)
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : tr('ui.importError'))
      } finally {
        set({ busy: false })
      }
    },
    cancelReceive() {
      if (!get().receiving && !get().receipt) set({ ticket: null })
    },
    async finishReceive(ticket, receipt) {
      if (ticket !== get().ticket) return
      try {
        await acknowledge(ticket, receipt)
      } catch {
        // Keep the receipt available for retry after the archive has been saved.
        return
      }
      if (ticket === get().ticket) set({ ticket: null, receipt: null })
    },
    async receive() {
      const { ticket, receiving, receipt, busy, pendingImport } = get()
      if (!ticket || receiving || busy || pendingImport) return
      set({ receiving: true })
      try {
        if (completionSave) await completionSave
        if (receipt) await get().finishReceive(ticket, receipt)
        else await get().saveImport({ ...(await receiveExport(ticket)), ticket })
      } catch (error) {
        if (ticket === get().ticket)
          wMessage.error(
            tr('ui.receiveError', {
              value0: error instanceof Error ? error.message : tr('ui.connectionError'),
            }),
          )
      } finally {
        set({ receiving: false })
      }
    },
    async switchAccount(id) {
      const { activeKey, busy, receiving, pendingImport } = get()
      if (id === activeKey || busy || receiving || pendingImport) return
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
      const { data, activeKey, busy, receiving, pendingImport } = get()
      if (!data || key !== activeKey || busy || receiving || pendingImport) return
      set({ busy: true })
      try {
        if (completionSave) await completionSave
        await deleteArchive(activeKey)
        await get().refreshArchives()
        wMessage.success(tr('common.archiveDeleted'))
      } catch (error) {
        wMessage.error(error instanceof Error ? error.message : tr('common.deleteArchiveError'))
      } finally {
        set({ busy: false })
      }
    },
    async setAchievementCompleted(id, completed) {
      if (useCaptureStore.getState().running) return
      const { data, activeKey, busy, receiving, pendingImport } = get()
      if (!data || activeKey !== archiveKey(data.uid) || busy || receiving || pendingImport) return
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
              const { raw, ...state } = await editArchive(
                activeKey,
                committed,
                (stored) => applyEdits(stored, edits),
                getLoadedCatalog(),
              )
              const snapshot = {
                ...state,
                data: raw === undefined ? null : await loadAccount(raw),
              }
              if (snapshot.activeKey !== activeKey || !snapshot.data) {
                if (completionQueue.length) wMessage.error(tr('ui.storageSaveError'))
                completionQueue.length = 0
                set({
                  ...snapshot,
                  hiddenCompletedIds: get().filters.hideCompleted
                    ? getCompletedIds(snapshot.data)
                    : undefined,
                })
                return
              }
              committed = snapshot.data
              set({ archives: snapshot.archives, data: applyEdits(committed, completionQueue) })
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
    async download() {
      const { data, busy, receiving, pendingImport } = get()
      if (!data || busy || receiving || pendingImport || useCaptureStore.getState().running) return
      set({ busy: true })
      try {
        const result = await exportArchive(data)
        if (result === 'saved') wMessage.success(tr('desktop.achievementFileSaved'))
        else if (result === 'downloadStarted') wMessage.info(tr('ui.downloadStarted'))
      } catch {
        wMessage.error(tr('desktop.captureDiagnostics.reason.saveFailed'))
      } finally {
        set({ busy: false })
      }
    },
    connect() {
      function acceptTicket() {
        if (!location.hash.includes('handoff=')) return
        const ticket = parseTicket(location.hash)
        history.replaceState(history.state, '', location.pathname + location.search)
        if (!ticket) {
          wMessage.error(tr('ui.invalidTicket'))
          return
        }
        const current = get().ticket
        if (current?.key === ticket.key && current.port === ticket.port) return
        set((state) => {
          state.ticket = ticket
          state.receipt = null
          if (state.pendingImport?.ticket) state.pendingImport = null
        })
      }
      window.addEventListener('hashchange', acceptTicket)
      acceptTicket()
      const controller = new AbortController()
      initialLoad = controller
      const { signal } = controller
      set({ busy: true })
      void Promise.resolve(completionSave)
        .then(() => {
          if (!signal.aborted) return get().refreshArchives({ signal })
        })
        .catch((error: unknown) => {
          if (!signal.aborted && initialLoad === controller)
            wMessage.error(error instanceof Error ? error.message : tr('ui.readError'))
        })
        .finally(() => {
          if (!signal.aborted && initialLoad === controller) {
            initialLoad = undefined
            set({ busy: false })
          }
        })
      return () => {
        controller.abort()
        if (initialLoad === controller) initialLoad = undefined
        window.removeEventListener('hashchange', acceptTicket)
      }
    },
  })),
)
