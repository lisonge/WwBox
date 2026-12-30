import { create } from 'zustand'
import { tr } from '#src/i18n/index.ts'
import {
  downloadInstaller,
  InvalidInstaller,
  type InstallerProgress,
} from '#src/lib/installer-download.ts'
import { wMessage } from './message.ts'
import { usePreferencesStore } from './preferences.ts'

type Download =
  | { status: 'confirm' | 'preparing' }
  | InstallerProgress
  | { status: 'ready'; name: string; url: string }
  | { status: 'failed'; invalid: boolean }

interface ExportToolStore {
  download: Download | null
  confirmDownload(): void
  startDownload(): Promise<void>
  saveInstaller(): void
  closeDownload(): void
}

export const useExportToolStore = create<ExportToolStore>((set, get) => {
  let job: AbortController | undefined
  return {
    download: null,
    confirmDownload() {
      if (!get().download) set({ download: { status: 'confirm' } })
    },
    async startDownload() {
      if (job || get().download?.status === 'ready') return
      const { signal } = (job = new AbortController())
      set({ download: { status: 'preparing' } })
      try {
        const { name, blob } = await downloadInstaller(
          usePreferencesStore.getState().language,
          signal,
          (download) => {
            if (!signal.aborted) set({ download })
          },
        )
        if (signal.aborted) return
        const url = URL.createObjectURL(blob)
        set({ download: { status: 'ready', name, url } })
        get().saveInstaller()
      } catch (error) {
        if (!signal.aborted)
          set({ download: { status: 'failed', invalid: error instanceof InvalidInstaller } })
      } finally {
        if (!signal.aborted) job = undefined
      }
    },
    saveInstaller() {
      const { download } = get()
      if (download?.status !== 'ready') return
      const link = document.createElement('a')
      link.href = download.url
      link.download = download.name
      link.click()
      wMessage.info(tr('ui.downloadStarted'))
    },
    closeDownload() {
      job?.abort()
      job = undefined
      const { download } = get()
      if (download?.status === 'ready') URL.revokeObjectURL(download.url)
      if (download) set({ download: null })
    },
  }
})
