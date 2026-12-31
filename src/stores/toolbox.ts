import { create } from 'zustand'
import { tr } from '#src/i18n/index.ts'
import { wMessage } from './message.ts'

export const qqGroupNumber = '964266906'

export const useToolboxStore = create(() => ({
  async copyQqGroupNumber() {
    try {
      await navigator.clipboard.writeText(qqGroupNumber)
      wMessage.success(tr('toolbox.qqGroupNumberCopied'))
    } catch {
      wMessage.error(tr('toolbox.qqGroupNumberCopyFailed'))
    }
  },
}))
