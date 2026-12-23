import { WButton, type WButtonProps } from '#src/components/ui/WButton.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import type { WSvgName } from '#src/lib/svg-names.ts'
export const button =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-(--color-border) bg-(--color-surface) px-3 text-sm enabled:hover:bg-(--color-surface-hover) data-[selected=true]:border-(--color-accent) data-[selected=true]:bg-(--color-selection) data-[selected=true]:text-(--color-accent)'
export const primary =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-3 text-sm font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover)'
export function Tool({
  icon,
  text,
  className = '',
  ...props
}: WButtonProps & { icon: WSvgName; text: string }) {
  return (
    <WTooltip text={text}>
      <WButton
        className={
          'inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-(--color-surface) text-(--color-accent) enabled:hover:bg-(--color-surface-hover) ' +
          className
        }
        {...props}
      >
        <WSvg name={icon} size={18} />
      </WButton>
    </WTooltip>
  )
}
