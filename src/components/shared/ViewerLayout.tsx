import { WButton } from '#src/components/ui/WButton.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { useEventListener } from 'ahooks'
import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import {
  clampSidebarWidth,
  getSidebarViewport,
  getSidebarWidth,
  isSameSidebarViewport,
} from '#src/lib/sidebar-width.ts'
import { useStore } from 'zustand'
import type { ArchiveStore } from '#src/stores/page-persistence.ts'
import { useScrollMemory } from '#src/lib/useScrollMemory.ts'

interface ResizeDrag {
  pointerId: number
  startX: number
  startWidth: number
}

export function ViewerLayout({ children, store }: { children: ReactNode; store: ArchiveStore }) {
  const sidebar = useStore(store, (state) => state.view.sidebar)
  const [viewport, setViewport] = useState(getSidebarViewport)
  const [draftWidth, setDraftWidth] = useState<number | null>(null)
  const drag = useRef<ResizeDrag | null>(null)
  const width = clampSidebarWidth(
    draftWidth ?? getSidebarWidth(sidebar, viewport),
    viewport.viewportWidth - 64,
  )

  function finishResize() {
    drag.current = null
    setDraftWidth(null)
  }

  function syncViewport() {
    const next = getSidebarViewport()
    if (isSameSidebarViewport(viewport, next)) return true
    finishResize()
    setViewport(next)
    store.getState().saveLayout({ sidebar: null })
    return false
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    if (!syncViewport()) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }
    setDraftWidth(width)
  }

  useEventListener('pointermove', (event) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointerId) return
    if ((event.buttons & 1) === 0) {
      finishResize()
      return
    }
    const width = current.startWidth + event.clientX - current.startX
    setDraftWidth(clampSidebarWidth(width, viewport.viewportWidth - 64))
  })
  useEventListener('pointerup', (event) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointerId || event.button !== 0) return
    if (!syncViewport()) return
    if (event.clientX !== current.startX) {
      const width = current.startWidth + event.clientX - current.startX
      store
        .getState()
        .saveLayout({
          sidebar: { ...viewport, width: clampSidebarWidth(width, viewport.viewportWidth - 64) },
        })
    }
    finishResize()
  })
  useEventListener('pointercancel', (event) => {
    if (event.pointerId === drag.current?.pointerId) finishResize()
  })
  useEventListener('blur', finishResize)
  useEventListener('resize', syncViewport)
  useEventListener('focus', syncViewport)

  return (
    <div
      className="app-shell relative min-h-0 flex-1 overflow-hidden"
      style={{ '--sidebar-width': `${width}px` } as CSSProperties}
    >
      {children}
      {draftWidth !== null && (
        <div className="fixed inset-0 z-30 cursor-ew-resize select-none sidebar-overlay:hidden" />
      )}
      <div
        className="sidebar-resize-handle group absolute inset-y-0 left-(--sidebar-width) z-31 w-2.5 cursor-ew-resize touch-none select-none sidebar-overlay:hidden"
        data-dragging={draftWidth !== null}
        onPointerDown={handlePointerDown}
        onDoubleClick={() => store.getState().saveLayout({ sidebar: null })}
        onLostPointerCapture={(event) => {
          if (event.pointerId === drag.current?.pointerId) finishResize()
        }}
      >
        <div className="sidebar-resize-marker pointer-events-none h-full w-1 bg-(--color-gold) opacity-0 group-hover:opacity-[0.68] group-data-[dragging=true]:opacity-100" />
      </div>
    </div>
  )
}

export function ViewerNavigation({
  open,
  onClose,
  testId,
  store,
  ready = true,
  children,
}: {
  open: boolean
  onClose: () => void
  testId: string
  store: ArchiveStore
  ready?: boolean
  children: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  useScrollMemory(
    viewport,
    (element) => {
      element.scrollTop = store.getState().view.sidebarScrollTop
    },
    (sidebarScrollTop) => store.getState().saveLayout({ sidebarScrollTop }),
    String(ready),
  )
  return (
    <>
      {open && (
        <WButton
          className="nav-scrim absolute inset-0 z-[29] hidden bg-(--color-scrim) sidebar-overlay:block"
          data-testid="收起导航"
          onClick={() => onClose()}
        />
      )}
      <div
        className="sidebar absolute inset-y-0 left-0 z-30 w-(--sidebar-width) overflow-hidden border-r border-(--color-border) bg-(--color-nav-page) sidebar-overlay:w-[min(var(--sidebar-width),calc(100vw-40px))] sidebar-overlay:[transform:translateX(-100%)] sidebar-overlay:transition-transform sidebar-overlay:duration-200 sidebar-overlay:data-[open=true]:[transform:translateX(0)]"
        data-open={open}
      >
        <WScrollArea
          ref={viewport}
          className="sidebar-scroll relative flex h-full w-full flex-col overflow-y-auto px-[18px] pt-2 pb-[22px] text-(--color-nav-muted) [--category-inset:6px] [--w-focus-offset:-2px] [--color-focus:var(--color-accent)] [--nav-gap:10px] [--nav-inset:12px] compact:px-3.5"
          data-testid={testId}
        >
          {children}
        </WScrollArea>
      </div>
    </>
  )
}
