import type { ReactNode } from 'react'
import { WPopover, type WPopoverTriggerElement } from '#src/components/ui/WPopover.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'

export function QuestDetails({
  testId,
  className = '',
  placement = 'bottom-end',
  content,
  children,
}: {
  testId: string
  className?: string
  placement?: 'bottom-start' | 'bottom-end' | 'right'
  content: ReactNode
  children: WPopoverTriggerElement
}) {
  return (
    <WPopover
      trigger={['hover', 'focus', 'click']}
      placement={placement}
      offset={placement === 'right' ? 48 : undefined}
      content={
        <WScrollArea
          data-testid={testId}
          className={`max-h-[min(400px,var(--w-popover-height))] max-w-[min(84vw,360px)] overflow-auto px-4 text-sm wrap-anywhere ${className}`}
        >
          {content}
        </WScrollArea>
      }
    >
      {children}
    </WPopover>
  )
}
