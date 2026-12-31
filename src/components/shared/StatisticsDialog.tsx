import { useState, type ReactNode } from 'react'
import { WIconButton } from '#src/components/ui/WIconButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
export function StatisticsDialog({
  heading,
  tooltip,
  name,
  children,
}: {
  heading: string
  tooltip: string
  name: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <WTooltip text={tooltip}>
        <WIconButton
          variant="ghost"
          data-testid={name + '-trigger'}
          data-expanded={open}
          className="size-8! text-(--color-nav-muted) enabled:hover:bg-(--color-nav-hover) hover:text-(--color-nav-text) data-[expanded=true]:bg-(--color-nav-hover) data-[expanded=true]:text-(--color-nav-text)"
          onClick={() => setOpen(true)}
        >
          <WSvg name="info" size={14} className="size-3.5!" />
        </WIconButton>
      </WTooltip>
      <WDialog
        heading={heading}
        closeTestId={'close-' + name}
        open={open}
        onOpenChange={setOpen}
        closeOnBackdrop
        className="w-[620px] overflow-hidden lg:w-[960px]"
        data-testid={name + '-dialog'}
      >
        {children}
      </WDialog>
    </>
  )
}
