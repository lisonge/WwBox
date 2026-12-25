import { useEventListener, useSize } from 'ahooks'
import { useRef, useState, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { primary, Tool } from './controls.tsx'

type Position = { clientX: number; clientY: number }
type Zoom = 'width' | 'fit' | number
const MAX_ZOOM = 4
const STEP = 1.25

function pinch(a: Position, b: Position) {
  return {
    clientX: (a.clientX + b.clientX) / 2,
    clientY: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  }
}

export function RouteImagePreview({ file }: { file: { url: string; name: string } }) {
  const { t } = useTranslation()
  const viewport = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const size = useSize(viewport)
  const [natural, setNatural] = useState<{ width: number; height: number }>()
  const [zoom, setZoom] = useState<Zoom>('width')
  const pointers = useRef(new Map<number, Position>())
  const dragged = useRef(false)
  const widthScale = size && natural ? size.width / natural.width : 1
  const fitScale = size && natural ? Math.min(widthScale, size.height / natural.height) : 1
  const scale = zoom === 'width' ? widthScale : zoom === 'fit' ? fitScale : Math.max(fitScale, zoom)
  const percent = scale < 0.01 ? Math.round(scale * 1000) / 10 : Math.round(scale * 100)

  // Keep the same point of the JPEG under the cursor or the midpoint of two fingers.
  function zoomAt(next: Zoom, origin?: Position, target = origin) {
    const view = viewport.current!
    const img = image.current!
    if (!natural || !size) return
    const rect = view.getBoundingClientRect()
    const before = img.getBoundingClientRect()
    const x = origin?.clientX ?? rect.left + rect.width / 2
    const y = origin?.clientY ?? rect.top + rect.height / 2
    const u = (x - before.left) / before.width
    const v = (y - before.top) / before.height
    const value = typeof next === 'number' ? Math.min(MAX_ZOOM, Math.max(fitScale, next)) : next
    flushSync(() => setZoom(value))
    const after = img.getBoundingClientRect()
    view.scrollBy(
      after.left + u * after.width - (target?.clientX ?? x),
      after.top + v * after.height - (target?.clientY ?? y),
    )
  }

  useEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16)
      zoomAt(scale * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), event)
    },
    { target: viewport, passive: false },
  )

  function handlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragged.current = pointers.current.size > 0
    pointers.current.set(event.pointerId, event)
  }

  function handlePointerMove(event: PointerEvent<HTMLButtonElement>) {
    const active = pointers.current
    const previous = active.get(event.pointerId)
    if (!previous) return
    const dx = previous.clientX - event.clientX
    const dy = previous.clientY - event.clientY
    if (!dragged.current && Math.hypot(dx, dy) < 4) return
    dragged.current = true
    active.set(event.pointerId, event)
    if (active.size === 1) {
      viewport.current!.scrollBy(dx, dy)
    } else {
      const other = [...active.values()].find((p) => p !== event)!
      const before = pinch(previous, other)
      const after = pinch(event, other)
      if (before.distance) zoomAt((scale * after.distance) / before.distance, before, after)
    }
  }

  return (
    <>
      <WScrollArea
        ref={viewport}
        data-testid="preview-viewport"
        className="h-[88dvh] min-h-0 overscroll-contain bg-(--color-surface-soft) [overflow-anchor:none]"
      >
        <WButton
          className="flex min-h-full w-max min-w-full cursor-grab! touch-none items-center justify-center select-none active:cursor-grabbing!"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onLostPointerCapture={(event) => pointers.current.delete(event.pointerId)}
          onClick={(event) => {
            if (event.detail && dragged.current) return
            const next = scale === widthScale ? Math.max(1, widthScale * 2) : 'width'
            zoomAt(next, event.detail ? event : undefined)
          }}
        >
          <img
            ref={image}
            data-testid="route-preview"
            src={file.url}
            className="block h-auto max-w-none"
            style={{ width: natural && size ? natural.width * scale : 0 }}
            decoding="async"
            draggable={false}
            onLoad={({ currentTarget }) =>
              setNatural({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
            }
          />
        </WButton>
      </WScrollArea>
      <div className="flex shrink-0 items-center gap-2 border-t border-(--color-border) px-2 py-2 text-sm sm:px-4 sm:py-3">
        <div className="flex shrink-0 items-center rounded-lg border border-(--color-border)">
          <Tool
            icon="minus"
            text={t('echoMap.zoomOut')}
            data-testid="preview-zoom-out"
            disabled={scale <= fitScale}
            onClick={() => zoomAt(scale / STEP)}
          />
          <WTooltip text={t('echoMap.fitWidth')}>
            <WButton
              className="h-9 w-14 rounded-md text-(--color-accent) tabular-nums hover:bg-(--color-surface-hover)"
              data-testid="preview-zoom"
              onClick={() => zoomAt('width')}
            >
              {percent}%
            </WButton>
          </WTooltip>
          <Tool
            icon="plus"
            text={t('echoMap.zoomIn')}
            data-testid="preview-zoom-in"
            disabled={scale >= MAX_ZOOM}
            onClick={() => zoomAt(scale * STEP)}
          />
        </div>
        <Tool
          icon="scan"
          text={t('echoMap.fitImage')}
          data-testid="preview-fit"
          onClick={() => zoomAt('fit')}
        />
        <a className={primary + ' ml-auto min-h-9! min-w-0'} href={file.url} download={file.name}>
          <WSvg name="arrow-down-to-line" className="shrink-0" size={16} />
          <WEllipsis>{t('echoMap.downloadImage')}</WEllipsis>
        </a>
      </div>
    </>
  )
}
