import { create } from 'zustand'
import { tr } from '#src/i18n/index.ts'
import { shareOrigin } from '#src/lib/environment.ts'
import { sharePath } from '#src/lib/share.ts'
import { wMessage } from '#src/stores/message.ts'
import { encodeV1 } from '#src/features/achievements/share/v1.ts'
import { useViewerStore } from './viewer.ts'

interface ShareDialog {
  url: string | null
  open(): void
  close(): void
  copy(url: string): Promise<void>
}

export const useAchievementShare = create<ShareDialog>()((set) => ({
  url: null,
  open() {
    const { data } = useViewerStore.getState()
    if (!data) return
    try {
      set({ url: shareOrigin + sharePath('/achievement', 1, encodeV1(data)) })
    } catch {
      wMessage.error(tr('ui.shareInvalid'))
    }
  },
  close() {
    set({ url: null })
  },
  async copy(url) {
    try {
      await navigator.clipboard.writeText(url)
      wMessage.success(tr('desktop.transfer.linkCopied'))
    } catch {
      wMessage.error(tr('native.webView2CopyFailed'))
    }
  },
}))
