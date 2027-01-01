import type { BusyState } from '#src/components/ui/useDelayedLoading.ts'
import { useControllableValue, useLatest } from 'ahooks'
import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type DOMAttributes,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { useOverlayPresence } from './useOverlayPresence.ts'
import './WPopover.css'

export type WPopoverPlacement =
  'top' | 'top-start' | 'top-end' | 'bottom' | 'bottom-start' | 'bottom-end' | 'left' | 'right'

type PopoverTrigger = 'click' | 'hover' | 'focus'
type TriggerTarget = HTMLElement | SVGElement
export type WPopoverTriggerElement = ReactElement<
  DOMAttributes<TriggerTarget> & {
    ref?: Ref<TriggerTarget>
    disabled?: boolean
    loading?: BusyState
    busy?: BusyState
    'data-expanded'?: boolean
  }
>

type PanelOptions = Omit<ComponentProps<'div'>, 'children' | 'content' | 'ref' | 'popover'> & {
  placement?: WPopoverPlacement
  offset?: number
  matchTriggerWidth?: boolean
  dismissible?: boolean
}

type AnchoredProps = PanelOptions & {
  content: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  anchorRef: RefObject<TriggerTarget | null>
}

type TriggeredProps = Omit<PanelOptions, 'onPointerEnter' | 'onPointerLeave' | 'onKeyDown'> & {
  children: WPopoverTriggerElement
  openDelay?: number
  closeDelay?: number
  interactive?: boolean
  content: ReactNode | ((actions: { close: () => void }) => ReactNode)
  trigger?: PopoverTrigger | readonly PopoverTrigger[]
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

export type WPopoverProps = TriggeredProps | AnchoredProps

export function WPopover(props: WPopoverProps) {
  if ('anchorRef' in props) return <PopoverPanel {...props} />
  return <TriggeredPopover {...props} />
}

function TriggeredPopover(props: TriggeredProps) {
  const { button, popoverProps, close } = usePopoverTrigger(props)
  const { content } = props
  return (
    <>
      {button}
      <PopoverPanel
        {...popoverProps}
        content={
          popoverProps.open && (typeof content === 'function' ? content({ close }) : content)
        }
      />
    </>
  )
}

function usePopoverTrigger(props: TriggeredProps) {
  const {
    children,
    content,
    trigger = 'click',
    interactive = true,
    openDelay = 200,
    closeDelay = 300,
    open: controlledOpen,
    defaultOpen,
    onOpenChange,
    ...panel
  } = props
  const [open, setOpen] = useControllableValue<boolean>(props, {
    valuePropName: 'open',
    defaultValuePropName: 'defaultOpen',
    defaultValue: false,
    trigger: 'onOpenChange',
  })
  const original = children.props
  const disabled =
    content == null || (interactive && !!(original.disabled || original.loading || original.busy))
  const hover = trigger.includes('hover')
  const click = trigger.includes('click')
  const focus = trigger.includes('focus')
  const generatedId = useId()
  const id = panel.id ?? generatedId
  const anchorRef = useRef<TriggerTarget>(null)
  const ref = useCallback(
    (element: TriggerTarget | null) => {
      anchorRef.current = element
      if (typeof original.ref === 'function') return original.ref(element)
      if (original.ref) original.ref.current = element
    },
    [original.ref],
  )

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    if (disabled && open) setOpen(false)
    return () => clearTimeout(timer.current)
  }, [disabled, open, setOpen])

  function changeOpen(next: boolean) {
    clearTimeout(timer.current)
    if (next !== open && (!next || !disabled)) setOpen(next)
  }

  function close() {
    changeOpen(false)
  }

  function scheduleOpen() {
    clearTimeout(timer.current)
    if (disabled || open) return
    timer.current = setTimeout(() => {
      if (!interactive && anchorRef.current?.dataset.expanded === 'true') return
      setOpen(true)
    }, openDelay)
  }

  function contains(target: EventTarget | null) {
    return (
      target instanceof Node &&
      (anchorRef.current?.contains(target) || document.getElementById(id)?.contains(target))
    )
  }

  function scheduleClose(relatedTarget: EventTarget | null) {
    clearTimeout(timer.current)
    if (!open || (interactive && (contains(relatedTarget) || contains(document.activeElement))))
      return
    if (closeDelay === 0) close()
    else timer.current = setTimeout(close, closeDelay)
  }

  const interactionProps = {
    onPointerEnter(event: PointerEvent<TriggerTarget>) {
      if (hover && event.pointerType === 'mouse') scheduleOpen()
    },
    onPointerLeave(event: PointerEvent<TriggerTarget>) {
      if (hover && (!interactive || event.pointerType === 'mouse'))
        scheduleClose(event.relatedTarget)
    },
  }

  return {
    close,
    button: cloneElement(children, {
      ref,
      ...(interactive && { 'data-expanded': open && !disabled }),
      onPointerEnter(event) {
        original.onPointerEnter?.(event)
        interactionProps.onPointerEnter(event)
      },
      onPointerLeave(event) {
        original.onPointerLeave?.(event)
        interactionProps.onPointerLeave(event)
      },
      onPointerDown(event) {
        original.onPointerDown?.(event)
        if (!interactive) close()
      },
      onFocus(event) {
        original.onFocus?.(event)
        if (focus && event.currentTarget.matches(':focus-visible')) scheduleOpen()
      },
      onBlur(event) {
        original.onBlur?.(event)
        if (focus) scheduleClose(event.relatedTarget)
      },
      onKeyDown(event) {
        original.onKeyDown?.(event)
        if (event.key === 'Escape') clearTimeout(timer.current)
      },
      onClick(event) {
        original.onClick?.(event)
        if (!interactive) return close()
        if (!click || event.defaultPrevented) return
        changeOpen(!open)
      },
    }),
    popoverProps: {
      ...panel,
      ...(interactive && interactionProps),
      id,
      anchorRef,
      open: open && !disabled,
      onOpenChange: changeOpen,
    },
  }
}

// Escape dismisses one layer at a time, even when focus stays on a trigger.
const escapeStack: HTMLDivElement[] = []

function PopoverPanel({
  open,
  placement = 'bottom-start',
  offset = 6,
  matchTriggerWidth = false,
  dismissible = true,
  onOpenChange,
  anchorRef,
  content: children,
  className = '',
  ...props
}: AnchoredProps) {
  const ref = useRef<HTMLDivElement>(null)
  const updatePosition = useRef<(() => void) | null>(null)
  const { present, content } = useOverlayPresence(open, ref, children)
  const change = useLatest(onOpenChange)

  useLayoutEffect(() => {
    const element = ref.current
    if (!open || !dismissible || !element) return
    escapeStack.push(element)
    const onClick = (event: MouseEvent) => {
      // Top-layer popovers remain DOM descendants of their parent panel.
      const target = event.target
      if (
        target instanceof Node &&
        !element.contains(target) &&
        !anchorRef.current?.contains(target)
      )
        change.current(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || escapeStack.at(-1) !== element) return
      event.preventDefault()
      change.current(false)
      if (element.contains(document.activeElement))
        anchorRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKeyDown)
      escapeStack.splice(escapeStack.indexOf(element), 1)
    }
  }, [open, dismissible, anchorRef, change])

  // A persistent anchor can move when its siblings change without resizing itself.
  useLayoutEffect(() => {
    if (open) updatePosition.current?.()
  })

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let positionFrame = 0
    const beforeToggle = (event: Event) => {
      if (open && (event as ToggleEvent).newState === 'closed') change.current(false)
    }
    element.addEventListener('beforetoggle', beforeToggle)
    const position = () => {
      const anchor = anchorRef.current
      if (!anchor) return
      const rect = anchor.getBoundingClientRect()
      const viewport = window.visualViewport
      const width = viewport?.width ?? innerWidth
      const height = viewport?.height ?? innerHeight
      const offsetX = viewport?.offsetLeft ?? 0
      const offsetY = viewport?.offsetTop ?? 0
      const padding = 8
      const below = height + offsetY - rect.bottom - offset - padding
      const above = rect.top - offsetY - offset - padding
      let side = placement.split('-')[0]
      if (side === 'bottom' && below < 240 && above > below) side = 'top'
      else if (side === 'top' && above < 240 && below > above) side = 'bottom'
      const available = side === 'top' ? above : side === 'bottom' ? below : height - padding * 2
      element.style.setProperty('--w-popover-height', Math.max(0, available) + 'px')
      element.style.width = matchTriggerWidth
        ? Math.min(rect.width, width - padding * 2) + 'px'
        : ''
      element.style.minWidth = Math.min(rect.width, width - padding * 2) + 'px'
      element.style.maxWidth = width - padding * 2 + 'px'
      let left = rect.left
      let top = side === 'top' ? rect.top - element.offsetHeight - offset : rect.bottom + offset
      if (side === 'left' || side === 'right') {
        left = side === 'left' ? rect.left - element.offsetWidth - offset : rect.right + offset
        top = rect.top + (rect.height - element.offsetHeight) / 2
      } else if (placement.endsWith('-end')) left = rect.right - element.offsetWidth
      else if (!placement.includes('-')) left = rect.left + (rect.width - element.offsetWidth) / 2
      const clamp = (value: number, min: number, max: number) =>
        Math.max(min, Math.min(value, Math.max(min, max)))
      element.style.left =
        clamp(left, offsetX + padding, offsetX + width - element.offsetWidth - padding) + 'px'
      element.style.top =
        clamp(top, offsetY + padding, offsetY + height - element.offsetHeight - padding) + 'px'
      element.dataset.side = side
    }
    if (open) {
      position()
      if (!element.matches(':popover-open')) element.showPopover()
      position()
    } else if (element.matches(':popover-open')) element.hidePopover()
    const schedulePosition = () => {
      cancelAnimationFrame(positionFrame)
      positionFrame = requestAnimationFrame(position)
    }
    updatePosition.current = schedulePosition
    const observer = new ResizeObserver(schedulePosition)
    if (anchorRef.current) observer.observe(anchorRef.current)
    observer.observe(element)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    window.visualViewport?.addEventListener('resize', position)
    window.visualViewport?.addEventListener('scroll', position)
    return () => {
      updatePosition.current = null
      cancelAnimationFrame(positionFrame)
      element.removeEventListener('beforetoggle', beforeToggle)
      observer.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
      window.visualViewport?.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('scroll', position)
    }
  }, [open, anchorRef, present, placement, offset, matchTriggerWidth])

  if (!present) return null
  return (
    <div
      {...props}
      ref={ref}
      popover="manual"
      className={`w-popover fixed inset-auto m-0 w-max overflow-hidden rounded-lg border-[length:var(--popover-border-width,1px)] border-(--color-border) bg-[var(--popover-bg,var(--color-surface))] p-[var(--popover-padding,0px)] text-[color:var(--popover-text,var(--color-text))] shadow-[0_8px_28px] shadow-(color:--color-shadow)/20 ${className}`}
      data-state={open ? 'open' : 'closing'}
    >
      {content}
    </div>
  )
}
