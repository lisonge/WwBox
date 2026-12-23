import type { MapDataset } from '#src/features/echo-map/domain/types.ts'
import type { RouteExportProgress } from '#src/features/echo-map/export/image-export.ts'
import { planRoutes } from '#src/features/echo-map/route/plan.ts'
import { createPlanner, UnreachableFloor } from '#src/features/echo-map/route/worker-client.ts'
import { create } from 'zustand'
import { useExplorer } from './explorer.ts'
import { tr } from '#src/i18n/index.ts'
import { fileTimestamp } from '#src/lib/file-timestamp.ts'
type ImageFile = { url: string; name: string }
type Progress = RouteExportProgress | { stage: 'planning'; completed: number; total: number }
interface RouteExportState {
  connect: () => () => void
  error: 'echoMap.noPath' | 'echoMap.failed' | null
  open: boolean
  files: ImageFile[]
  index: number
  select: (index: number) => void
  progress: Progress
  start: () => Promise<void>
  close: () => void
}
const initial: Progress = { stage: 'planning', completed: 0, total: 0 }

async function planForExport(
  data: MapDataset,
  echoes: string[],
  signal: AbortSignal,
  report: (progress: Progress) => void,
) {
  const planner = createPlanner()
  signal.addEventListener('abort', planner.dispose)
  try {
    return await planRoutes(planner, data, echoes, (completed, total) =>
      report({ stage: 'planning', completed, total }),
    )
  } finally {
    signal.removeEventListener('abort', planner.dispose)
    if (!signal.aborted) planner.dispose()
  }
}

export const useRouteExport = create<RouteExportState>((set, get) => {
  let job: AbortController | undefined
  function invalidate() {
    const { open, files, close } = get()
    if (open) close()
    if (!files.length) return
    for (const file of files) URL.revokeObjectURL(file.url)
    set({ files: [], index: 0 })
  }
  return {
    connect() {
      // Image previews only depend on the targets and the localized dataset.
      const unsubscribe = useExplorer.subscribe((next, previous) => {
        if (next.echoes !== previous.echoes || next.data !== previous.data) invalidate()
      })
      return () => {
        unsubscribe()
        invalidate()
      }
    },
    error: null,
    open: false,
    files: [],
    index: 0,
    select: (index) => set({ index }),
    progress: initial,
    close() {
      job?.abort()
      job = undefined
      set({ open: false, error: null, progress: initial })
    },
    async start() {
      const { data, echoes, plan: visiblePlan, planning } = useExplorer.getState()
      if (!data || !echoes.length || (get().open && !get().error)) return
      if (get().files.length) {
        set({ open: true })
        return
      }
      const ctrl = (job = new AbortController())
      const report = (progress: Progress) => {
        if (job === ctrl) set({ progress })
      }
      set({ open: true, error: null, progress: initial })
      try {
        const plan = await (visiblePlan ??
          planning ??
          planForExport(data, echoes, ctrl.signal, report))
        ctrl.signal.throwIfAborted()
        report({ stage: 'layout', completed: 0, total: 0 })
        const { exportRouteImages } = await import('#src/features/echo-map/export/image-export.ts')
        ctrl.signal.throwIfAborted()
        const timestamp = fileTimestamp(new Date())
        const images = await exportRouteImages(
          {
            routePlan: plan,
            dataset: data,
            echoIds: echoes,
          },
          ctrl.signal,
          report,
        )
        if (job !== ctrl) return
        const prefix = `${tr('echoMap.routeFilePrefix')}-${tr('echoMap.overview')}-${timestamp}`
        set({
          files: images.map((image, index) => ({
            url: URL.createObjectURL(image),
            name: `${prefix}-${index + 1}.jpg`,
          })),
        })
      } catch (error) {
        if (job === ctrl)
          set({ error: error instanceof UnreachableFloor ? 'echoMap.noPath' : 'echoMap.failed' })
      } finally {
        if (job === ctrl) job = undefined
      }
    },
  }
})
