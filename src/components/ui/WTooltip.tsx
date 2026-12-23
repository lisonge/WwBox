import {
  cloneElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react'
import { WPopover, type WPopoverPlacement } from './WPopover.tsx'
type TooltipTarget = HTMLElement | SVGElement
type TargetProps = {
  ref?: Ref<TooltipTarget>
  onPointerEnter?: (event: React.PointerEvent<TooltipTarget>) => void
  onPointerLeave?: (event: React.PointerEvent<TooltipTarget>) => void
  onPointerDown?: (event: React.PointerEvent<TooltipTarget>) => void
  onFocus?: (event: React.FocusEvent<TooltipTarget>) => void
  onBlur?: (event: React.FocusEvent<TooltipTarget>) => void
  onClick?: (event: React.MouseEvent<TooltipTarget>) => void
  onKeyDown?: (event: React.KeyboardEvent<TooltipTarget>) => void
}
export type WTooltipProps = {
  text?: string
  children: ReactElement<TargetProps>
  placement?: WPopoverPlacement
  delay?: number
  pinned?: boolean
  onOpenChange?: (open: boolean) => void
}
export function WTooltip({
  text = '',
  children,
  placement = 'top',
  delay = 300,
  pinned = false,
  onOpenChange,
}: WTooltipProps) {
  const anchorRef = useRef<TooltipTarget>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const visible = (pinned || open) && !!text.trim()
  useLayoutEffect(() => {
    if (!visible || !onOpenChange) return
    onOpenChange(true)
    return () => onOpenChange(false)
  }, [visible, onOpenChange])
  function hide() {
    clearTimeout(timer.current)
    setOpen(false)
  }
  function show() {
    clearTimeout(timer.current)
    if (text.trim())
      timer.current = setTimeout(() => {
        if (anchorRef.current?.dataset.expanded !== 'true') setOpen(true)
      }, delay)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const original = children.props
  return (
    <>
      {cloneElement(children, {
        ref: (element) => {
          anchorRef.current = element
          if (typeof original.ref === 'function') return original.ref(element)
          if (original.ref) original.ref.current = element
        },
        onPointerEnter: (event) => {
          original.onPointerEnter?.(event)
          if (event.pointerType === 'mouse') show()
        },
        onPointerLeave: (event) => {
          original.onPointerLeave?.(event)
          hide()
        },
        onPointerDown: (event) => {
          original.onPointerDown?.(event)
          hide()
        },
        onFocus: (event) => {
          original.onFocus?.(event)
          if (event.currentTarget.matches(':focus-visible')) show()
        },
        onBlur: (event) => {
          original.onBlur?.(event)
          hide()
        },
        onClick: (event) => {
          original.onClick?.(event)
          hide()
        },
        onKeyDown: (event) => {
          original.onKeyDown?.(event)
          if (event.key === 'Escape') hide()
        },
      })}
      <WPopover
        manual={pinned}
        open={visible}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        placement={placement}
        offset={8}
        className="w-tooltip pointer-events-none text-[12px] leading-normal wrap-anywhere whitespace-pre-wrap [--popover-bg:var(--color-accent)] [--popover-border-width:0px] [--popover-padding:7px_10px] [--popover-text:var(--color-on-accent)]"
      >
        {text}
      </WPopover>
    </>
  )
}
