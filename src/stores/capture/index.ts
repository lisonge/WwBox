import { create } from 'zustand'
import { tr } from '#src/i18n/index.ts'
import { useDiagnosticsStore } from '../diagnostics.ts'
import { wMessage } from '../message.ts'
import type { Section } from '#src/core/accounts/index.ts'
import type { PendingAchievement } from './achievements.ts'
import type { PendingQuest } from './quests.ts'

interface CaptureState {
  dialog: Section | null
  running: Section | null
  pending: PendingAchievement | PendingQuest | null
  show(section: Section | null): void
  cancelOverwrite(): void
  capture(section: Section, replace?: boolean): Promise<void>
}

async function prepareCapture(section: Section) {
  const { useDesktopStore } = await import('../desktop.ts')
  if (!(await useDesktopStore.getState().saveGameSettings())) return
  const gamePath = useDesktopStore.getState().savedGamePath
  if (!gamePath) {
    wMessage.info(tr('desktop.gamePlaceholder'))
    return
  }
  return { section, gamePath }
}

export const useCaptureStore = create<CaptureState>((set, get) => ({
  dialog: null,
  running: null,
  pending: null,
  show: (dialog) => set({ dialog, pending: null }),
  cancelOverwrite: () => set({ pending: null }),
  async capture(section, replace = false) {
    const { running, pending } = get()
    if (running || (replace && pending?.section !== section)) return
    set({ running: section })
    try {
      const source = replace ? pending : await prepareCapture(section)
      if (!source) return
      const result =
        source.section === 'achievements'
          ? await (await import('./achievements.ts')).captureAchievements(source)
          : await (await import('./quests.ts')).captureQuests(source)
      if (result === 'saved') get().show(null)
      else if (result) set({ pending: result })
    } catch (error) {
      if (
        section === 'achievements' &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'globalUnsupported'
      ) {
        useDiagnosticsStore.getState().open('globalUnsupported')
        return
      }
      wMessage.error(error instanceof Error ? error.message : tr('ui.storageSaveError'))
    } finally {
      set({ running: null })
    }
  },
}))
