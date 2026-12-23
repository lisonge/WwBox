import { useRef, useState } from 'react'
import { WButton } from './WButton.tsx'
import { WPopover } from './WPopover.tsx'
import { WScrollArea } from './WScrollArea.tsx'
import { WSvg } from './WSvg.tsx'
import { selectTriggerClass } from './WSelect.tsx'
export interface CascaderItem {
  value: string
  label: string
  children?: CascaderItem[]
}
export type WCascaderProps = {
  label: string
  initialPath?: string[]
  options: CascaderItem[]
  onSelect: (value: string) => void
  className?: string
}

export function WCascader({
  label,
  initialPath = [],
  options,
  onSelect,
  className,
}: WCascaderProps) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, show] = useState(false)
  const [path, setPath] = useState<string[]>([])
  const columns = [options]
  const parents: CascaderItem[] = []
  for (const value of path) {
    const item = columns.at(-1)?.find((o) => o.value === value)
    if (!item?.children?.length) break
    parents.push(item)
    columns.push(item.children)
  }
  return (
    <>
      <WButton
        ref={ref}
        data-testid="cascader-trigger"
        data-expanded={open}
        className={selectTriggerClass + ' ' + className}
        onClick={() => {
          setPath(initialPath)
          show(!open)
        }}
      >
        <span className="truncate">{label}</span>
        <WSvg name="chevron-down" size={16} />
      </WButton>
      <WPopover
        open={open}
        onOpenChange={show}
        anchorRef={ref}
        offset={4}
        className="flex divide-x divide-(--color-border) text-sm"
        data-testid="cascader"
      >
        {columns.map((options, i) => (
          <div
            key={parents[i - 1]?.value ?? 'root'}
            data-cascader-column={i}
            className="min-w-36 max-w-60 p-2 max-md:hidden max-md:last:block max-md:w-60"
          >
            {i > 0 && (
              <WButton
                className="mb-2 flex w-full items-center gap-2 border-b border-(--color-border) p-2 font-medium md:hidden"
                onClick={() => setPath(path.slice(0, i - 1))}
              >
                <WSvg name="arrow-left" size={15} />
                {parents[i - 1].label}
              </WButton>
            )}
            <WScrollArea className="max-h-[min(52dvh,calc(var(--w-popover-height)-60px))] md:max-h-[min(36rem,calc(var(--w-popover-height)-18px))]">
              {options.map((o) => (
                <WButton
                  key={o.value}
                  data-value={o.value}
                  data-selected={path[i] === o.value}
                  className="flex min-h-10 w-full items-center justify-between gap-4 rounded-md px-3 py-2 text-left not-last:mb-1 hover:bg-(--color-surface-hover) data-[selected=true]:bg-(--color-selection) data-[selected=true]:text-(--color-accent)"
                  onClick={() => {
                    if (o.children?.length) setPath([...path.slice(0, i), o.value])
                    else {
                      show(false)
                      onSelect(o.value)
                    }
                  }}
                >
                  <span className="min-w-0 break-words">{o.label}</span>
                  {!!o.children?.length && <WSvg name="chevron-right" size={15} />}
                </WButton>
              ))}
            </WScrollArea>
          </div>
        ))}
      </WPopover>
    </>
  )
}
