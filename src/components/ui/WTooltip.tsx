import { useLayoutEffect, useState } from 'react'
import { WPopover, type WPopoverPlacement, type WPopoverTriggerElement } from './WPopover.tsx'

export type WTooltipProps = {
  text?: string
  children: WPopoverTriggerElement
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
  const [open, setOpen] = useState(false)
  const content = text.trim() ? text : null
  const visible = (pinned || open) && content !== null
  useLayoutEffect(() => {
    if (!visible || !onOpenChange) return
    onOpenChange(true)
    return () => onOpenChange(false)
  }, [visible, onOpenChange])

  return (
    <WPopover
      trigger={['hover', 'focus']}
      interactive={false}
      openDelay={delay}
      closeDelay={0}
      popover={pinned ? 'manual' : 'hint'}
      open={visible}
      onOpenChange={setOpen}
      placement={placement}
      offset={8}
      className="w-tooltip pointer-events-none text-[12px] leading-normal wrap-anywhere whitespace-pre-wrap [--popover-bg:var(--color-accent)] [--popover-border-width:0px] [--popover-padding:7px_10px] [--popover-text:var(--color-on-accent)]"
      content={content}
    >
      {children}
    </WPopover>
  )
}
