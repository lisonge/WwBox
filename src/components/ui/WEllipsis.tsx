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
}

export function WEllipsis({
  children,
  ref: outerRef,
  className = '',
  placement,
  tooltipText = children,
  tooltipDelay,
  side = 'end',
}: WEllipsisProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [truncated, setTruncated] = useState(false)
  useImperativeHandle(outerRef, () => ref.current!, [])

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let disposed = false
    const measure = () => {
      if (!disposed)
        setTruncated(element.clientWidth > 0 && element.scrollWidth > element.clientWidth)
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
      document.fonts.removeEventListener('loadingdone', measure)
      document.fonts.removeEventListener('loadingerror', measure)
    }
  }, [children])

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
