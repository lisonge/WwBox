import { useLayoutEffect, useRef, useState } from 'react'
import { WPopover } from './WPopover.tsx'
import { WButton } from './WButton.tsx'
import { WInput } from './WInput.tsx'
import { WCheckBox } from './WCheckBox.tsx'
import { WScrollArea } from './WScrollArea.tsx'
import { WSvg } from './WSvg.tsx'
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
}: {
  options: WMultiSelectProps['options']
  label?: string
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
      {icons.slice(0, total === 1 ? 1 : limit).map((o) => (
        <img key={o.id} src={o.iconUrl} className="shrink-0" width={iconSize} height={iconSize} />
      ))}
      {total < 2 && label && <span className="truncate">{label}</span>}
      {total >= 2 && <span ref={counter} className="shrink-0 whitespace-nowrap empty:hidden" />}
    </span>
  )
}
export function WMultiSelect({ options, values, placeholder, onChange }: WMultiSelectProps) {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, show] = useState(false),
    [text, search] = useState('')
  const filtered = options.filter((o) => o.name.toLowerCase().includes(text.toLowerCase()))
  const selected = options.filter((o) => values.includes(o.id))
  const n = filtered.filter((o) => values.includes(o.id)).length
  function toggle(ids: string[], add: boolean) {
    onChange(add ? [...new Set([...values, ...ids])] : values.filter((id) => !ids.includes(id)))
  }
  function change(value: boolean) {
    show(value)
    search('')
  }
  return (
    <>
      <WButton
        ref={anchor}
        className={selectTriggerClass + ' w-full'}
        onClick={() => change(!open)}
        data-expanded={open}
      >
        <SelectedOptions options={selected} label={selected[0]?.name ?? placeholder} />
        <WSvg name="chevron-down" size={16} />
      </WButton>
      <WPopover
        open={open}
        onOpenChange={change}
        matchTriggerWidth
        anchorRef={anchor}
        className="[--popover-padding:0.5rem]"
      >
        <WInput
          autoFocus
          className="w-full"
          placeholder={placeholder}
          value={text}
          onChange={(e) => search(e.target.value)}
        />
        <div className="flex items-center py-1">
          <WCheckBox
            className="shrink-0"
            ref={(el) => {
              if (el) el.indeterminate = n > 0 && n < filtered.length
            }}
            checked={!!n && n === filtered.length}
            disabled={!filtered.length}
            onCheckedChange={(add) =>
              toggle(
                filtered.map((o) => o.id),
                add,
              )
            }
          />
          <SelectedOptions options={selected} />
        </div>
        <WScrollArea className="max-h-[min(38dvh,320px)]">
          {filtered.map((o) => (
            <WCheckBox
              className="flex! w-full"
              key={o.id}
              checked={values.includes(o.id)}
              onCheckedChange={(v) => toggle([o.id], v)}
            >
              <span className="flex items-center gap-2">
                {o.iconUrl && <img src={o.iconUrl} className="size-7" />}
                {o.name}
              </span>
            </WCheckBox>
          ))}
        </WScrollArea>
      </WPopover>
    </>
  )
}
