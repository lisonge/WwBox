import { useDebounceFn } from 'ahooks'
import { useEffect, useState } from 'react'

export type BusyState = false | 'pending' | 'visible'

// Pass a request ID when a new operation can replace one still in progress.
export function useDelayedLoading(active: boolean | string): BusyState {
  const [visible, setVisible] = useState<boolean | string>(false)
  const { run, cancel } = useDebounceFn(() => setVisible(active), { wait: 200 })
  useEffect(() => {
    setVisible(false)
    if (active) run()
    return cancel
  }, [active, run, cancel])
  return !!active && (visible === active ? 'visible' : 'pending')
}

export function busyProps(disabled?: boolean, busy?: BusyState) {
  return {
    disabled: !!(disabled || busy),
    'data-disabled': disabled || busy === 'visible' || undefined,
    'data-busy': (!disabled && busy) || undefined,
  }
}
