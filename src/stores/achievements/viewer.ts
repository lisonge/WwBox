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
import {
  acknowledge,
  parseTicket,
  receiveExport,
  type Ticket,
} from '#src/features/achievements/lib/handoff.ts'
import { selectCapturedArchive } from '#src/features/achievements/lib/archives.ts'
import { archiveKey, defaultArchiveKey } from '#src/core/accounts/identity.ts'
import { deleteArchive, saveArchive } from '#src/core/archives/achievements.ts'
import {
  getLoadedCatalog,
  loadCatalog,
  loadAccount,
} from '#src/core/catalog/achievements.ts'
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
  ticket: ReturnType<typeof parseTicket>
  receipt: string | null
  receiving: boolean
  data: AchievementView | null
  pendingImport: (ArchiveImport & { existingTime: string }) | null
  busy: boolean
  hiddenCompletedIds?: ReadonlySet<number>
  update(patch: Partial<ViewerFilters>): void
  selectScope(category: number | null, group?: number | null): void
  refreshArchives(options?: {
    signal?: AbortSignal
    resetPosition?: boolean
    select?: string
  }): Promise<void>
  saveImport(input: ArchiveImport, approvedTime?: string): Promise<void>
  acceptCapture(uid: string): Promise<void>
  importShare(token: string, signal: AbortSignal): Promise<void>
  confirmImport(accept: boolean): Promise<void>
  receive(): Promise<void>
  cancelReceive(): void
  finishReceive(ticket: Ticket, receipt: string): Promise<void>
  switchAccount(id: string): Promise<void>
  deleteAccount(key: string): Promise<void>
  setAchievementCompleted(id: number, completed: boolean): Promise<void>
  load(signal?: AbortSignal): Promise<void>
  connect(): () => void
}
type ArchiveImport =
  | { data: AchievementView; ticket?: never; fromShare: true }
  | { data: AchievementView; ticket: Ticket; transferId: string; fromShare?: never }
let initialLoad: AbortSignal | undefined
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

export const useViewerStore = createArchiveStore<ViewerStore>(
  'achievements',
  viewSchema,
  (set, get) => ({
    ticket: null,
    receipt: null,
    receiving: false,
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
    async saveImport(input, approvedTime) {
      if (useCaptureStore.getState().running) return
      if (input.ticket && input.ticket !== get().ticket) return
      const { conflict } = await saveArchive(
        exportPayload(input.data),
        approvedTime,
        input.fromShare,
      )
      if (conflict) {
        if (!input.ticket || input.ticket === get().ticket)
          set({ pendingImport: { ...input, existingTime: conflict } })
        return
      }
      set((state) => {
        state.pendingImport = null
        if (input.fromShare) state.view.listPosition = null
      })
      if (input.ticket && input.ticket === get().ticket) set({ receipt: input.transferId })
      // A share link redirects to the viewer route, which loads the selected archive.
      if (!input.fromShare || approvedTime) await get().refreshArchives({ resetPosition: true })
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
      return () => window.removeEventListener('hashchange', acceptTicket)
    },
  }),
)
