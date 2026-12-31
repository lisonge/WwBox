import { useState, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ArchiveStore } from '#src/stores/page-persistence.ts'
import { useScrollMemory } from './useScrollMemory.ts'

interface RowOptions {
  count: number
  getItemKey(index: number): number | string
  estimateSize(index: number): number
  gap?: number
  paddingStart?: number
  paddingEnd?: number
}

export function useArchiveVirtualizer(
  viewport: RefObject<HTMLDivElement | null>,
  store: ArchiveStore,
  resetKey: string,
  options: RowOptions,
) {
  const [initial] = useState(() => store.getState().view.listPosition)
  const virtualizer = useVirtualizer({
    ...options,
    getScrollElement: () => viewport.current,
    overscan: 6,
    useAnimationFrameWithResizeObserver: true,
    // Align the saved point within the row, even while estimated heights are replaced.
    scrollPaddingStart: -(initial?.offset ?? 0),
  })

  useScrollMemory(
    viewport,
    () => {
      const { listPosition } = store.getState().view
      if (listPosition) {
        for (let index = 0; index < options.count; index++) {
          if (options.getItemKey(index) === listPosition.key) {
            virtualizer.scrollToIndex(index, { align: 'start' })
            return
          }
        }
      }
      virtualizer.scrollToOffset(0)
    },
    (top) => {
      const row = virtualizer.getVirtualItems().find((item) => item.end > top)
      const { activeKey, saveLayout } = store.getState()
      saveLayout({
        listPosition:
          row && top > 0
            ? { account: activeKey, key: options.getItemKey(row.index), offset: top - row.start }
            : null,
      })
    },
    resetKey,
  )
  return virtualizer
}
