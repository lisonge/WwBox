import { WButton } from './WButton.tsx'
import type { ReactNode } from 'react'
export type WSwitchProps = {
  checked: boolean
  onCheckedChange: (value: boolean) => void
  children: ReactNode
}
export function WSwitch({ checked, onCheckedChange, children }: WSwitchProps) {
  return (
    <WButton
      onClick={() => onCheckedChange(!checked)}
      className="flex w-full items-center justify-between gap-3 py-1 text-sm"
    >
      <span className="text-start">{children}</span>
      <span
        data-selected={checked}
        className="w-9 shrink-0 rounded-full bg-(--color-border-strong) p-0.5 transition-colors data-[selected=true]:bg-(--color-accent)"
      >
        <span
          data-selected={checked}
          className="block size-4 rounded-full bg-white transition-transform data-[selected=true]:translate-x-4"
        />
      </span>
    </WButton>
  )
}
