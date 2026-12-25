import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { WTooltip, type WTooltipProps } from './WTooltip.tsx'

export type WEllipsisProps = {
  children: string
  ref?: Ref<HTMLSpanElement>
  className?: string
  placement?: WTooltipProps['placement']
  tooltipText?: string
  tooltipDelay?: number
  side?: 'start' | 'end'
  autoSize?: { minFontSize: number; maxFontSize: number; stepSize: number }
}

export function WEllipsis({
  children,
  ref: outerRef,
  className = '',
  placement,
  tooltipText = children,
  tooltipDelay,
  side = 'end',
  autoSize,
}: WEllipsisProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [truncated, setTruncated] = useState(false)
  const { minFontSize = 0, maxFontSize = 0, stepSize = 0 } = autoSize ?? {}
  useImperativeHandle(outerRef, () => ref.current!, [])

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let disposed = false
    const measure = () => {
      if (disposed) return
      const width = element.clientWidth
      if (width > 0 && stepSize > 0) {
        for (let size = maxFontSize; ; size = Math.max(minFontSize, size - stepSize)) {
          element.style.fontSize = `${size}px`
          if (size <= minFontSize || element.scrollWidth <= width) break
        }
      }
      setTruncated(width > 0 && element.scrollWidth > width)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    void document.fonts.ready.then(measure)
    document.fonts.addEventListener('loadingdone', measure)
    document.fonts.addEventListener('loadingerror', measure)
    return () => {
      disposed = true
      observer.disconnect()
      if (stepSize > 0) element.style.removeProperty('font-size')
      document.fonts.removeEventListener('loadingdone', measure)
      document.fonts.removeEventListener('loadingerror', measure)
    }
  }, [children, minFontSize, maxFontSize, stepSize])

  return (
    <WTooltip text={truncated ? tooltipText : ''} placement={placement} delay={tooltipDelay}>
      <span
        ref={ref}
        className={`w-ellipsis block max-w-full min-w-0 truncate ${side === 'start' ? 'text-left [direction:rtl]' : ''} ${className}`}
        data-truncated={truncated}
      >
        {side === 'start' ? (
          <span dir="ltr" className="[unicode-bidi:isolate]">
            {children}
          </span>
        ) : (
          children
        )}
      </span>
    </WTooltip>
  )
}
