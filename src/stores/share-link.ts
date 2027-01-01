import { create } from 'zustand'
import { tr } from '#src/i18n/index.ts'
import { shareOrigin } from '#src/lib/environment.ts'
import { sharePath } from '#src/core/share/link.ts'
import { wMessage } from '#src/stores/message.ts'
interface ShareDialog {
  url: string | null
  open(): void
  close(): void
  copy(url: string): Promise<void>
}

export function createShareDialog(
  path: Parameters<typeof sharePath>[0],
  encode: () => string | undefined,
  errorKey: string,
) {
  return create<ShareDialog>()((set) => ({
    url: null,
    open() {
      try {
        const payload = encode()
        if (payload) set({ url: shareOrigin + sharePath(path, 1, payload) })
      } catch {
        wMessage.error(tr(errorKey))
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
}
