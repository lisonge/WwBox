import { create } from 'zustand'
import { tr } from '#src/i18n/index.ts'
import { host } from '#src/platform/bridge.ts'
import { wMessage } from './message.ts'

type DiagnosticsContext = 'default' | 'globalUnsupported'

interface DiagnosticsState {
  dialog: DiagnosticsContext | null
  exporting: boolean
  open(context?: DiagnosticsContext): void
  close(): void
  exportLogs(): Promise<void>
}

export const useDiagnosticsStore = create<DiagnosticsState>((set, get) => ({
  dialog: null,
  exporting: false,
  open: (dialog = 'default') => set({ dialog }),
  close: () => set({ dialog: null }),
  async exportLogs() {
    if (get().exporting) return
    set({ exporting: true })
    try {
      const saved = await host.diagnosticsExport()
      if (saved) wMessage.success(tr('settings.diagnosticsExported'))
    } catch (error) {
      wMessage.error(error instanceof Error ? error.message : tr('ui.storageSaveError'))
    } finally {
      set({ exporting: false })
    }
  },
}))
