import { useLayoutEffect, useRef, useState } from 'react'
import { WPopover } from './WPopover.tsx'
import { WButton } from './WButton.tsx'
import { WCheckBox } from './WCheckBox.tsx'
import { WScrollArea } from './WScrollArea.tsx'
import { WSvg } from './WSvg.tsx'
import { WTooltip } from './WTooltip.tsx'
import { selectTriggerClass } from './WSelect.tsx'

export type WMultiSelectProps = {
  options: readonly { id: string; name: string; iconUrl?: string }[]
  values: string[]
  placeholder: string
  onChange: (ids: string[]) => void
}
const iconSize = 24

function SelectedOptions({
  options,
  label,
  onRemove,
}: {
  options: WMultiSelectProps['options']
  label?: string
  onRemove?: (id: string) => void
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const counter = useRef<HTMLSpanElement>(null)
  const [limit, setLimit] = useState(0)
  const icons = options.filter((o) => o.iconUrl)
  const total = options.length
  const iconCount = icons.length
  useLayoutEffect(() => {
    if (total < 2) return
    const row = ref.current!
    const badge = counter.current!
    const measure = () => {
      const width = row.getBoundingClientRect().width
      const gap = parseFloat(getComputedStyle(row).columnGap)
      const step = iconSize + gap
      let count = Math.min(iconCount, Math.floor((width + gap) / step))
      // Try the fullest row first. The suffix can lose a digit when another icon fits.
      while (count < total) {
        badge.textContent = '+' + (total - count)
        if (!count || count * step + badge.getBoundingClientRect().width <= width) break
        count--
      }
      if (count === total) badge.textContent = ''
      setLimit(count)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    observer.observe(badge)
    measure()
    return () => observer.disconnect()
  }, [total, iconCount])
  return (
    <span
      ref={ref}
      className="w-multi-select-values flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-sm"
    >
      {icons.slice(0, total === 1 ? 1 : limit).map((o) => {
        const icon = (
          <img key={o.id} src={o.iconUrl} className="shrink-0" width={iconSize} height={iconSize} />
        )
        if (!onRemove) return icon
        return (
          <WTooltip key={o.id} text={o.name}>
            <WButton
              className="shrink-0 rounded-sm hover:opacity-70 focus-visible:-outline-offset-2"
              onClick={() => onRemove(o.id)}
            >
              {icon}
            </WButton>
          </WTooltip>
        )
      })}
      {total < 2 && label && <span className="truncate">{label}</span>}
      {total >= 2 && <span ref={counter} className="shrink-0 whitespace-nowrap empty:hidden" />}
    </span>
  )
}
export function WMultiSelect({ options, values, placeholder, onChange }: WMultiSelectProps) {
  const selected = options.filter((o) => values.includes(o.id))
  function handleRemove(id: string) {
    onChange(values.filter((value) => value !== id))
  }
  return (
    <WPopover
      trigger="click"
      matchTriggerWidth
      className="flex max-h-(--w-popover-height) flex-col [--popover-padding:0.5rem]"
      content={
        <>
          <div className="flex items-center py-1">
            <WCheckBox
              autoFocus
              className="shrink-0"
              ref={(el) => {
                if (el) el.indeterminate = selected.length > 0 && selected.length < options.length
              }}
              checked={selected.length > 0 && selected.length === options.length}
              disabled={!options.length}
              onCheckedChange={(checked) => onChange(checked ? options.map((o) => o.id) : [])}
            />
            <SelectedOptions options={selected} onRemove={handleRemove} />
          </div>
          <WScrollArea className="min-h-0 max-h-[min(38dvh,320px)]">
            {options.map((o) => (
              <WCheckBox
                className="flex! w-full"
                key={o.id}
                checked={values.includes(o.id)}
                onCheckedChange={(checked) =>
                  checked ? onChange([...values, o.id]) : handleRemove(o.id)
                }
              >
                <span className="flex items-center gap-2">
                  {o.iconUrl && <img src={o.iconUrl} className="size-7" />}
                  {o.name}
                </span>
              </WCheckBox>
            ))}
          </WScrollArea>
        </>
      }
    >
      <WButton className={selectTriggerClass + ' w-full'}>
        <SelectedOptions options={selected} label={selected[0]?.name ?? placeholder} />
        <WSvg name="chevron-down" size={16} />
      </WButton>
    </WPopover>
  )
}
