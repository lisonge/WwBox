import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useMemoizedFn } from 'ahooks'

export function useScrollMemory(
  viewport: RefObject<HTMLDivElement | null>,
  restore: (element: HTMLDivElement) => void,
  save: (top: number) => void,
  resetKey?: string,
) {
  const pending = useRef<number | undefined>(undefined)
  const write = useMemoizedFn(save)
  useLayoutEffect(() => {
    const element = viewport.current!
    function flush() {
      if (pending.current === undefined) return
      window.clearTimeout(pending.current)
      pending.current = undefined
      write(element.scrollTop)
    }
    function scroll() {
      pending.current ??= window.setTimeout(flush, 150)
    }
    element.addEventListener('scroll', scroll)
    window.addEventListener('pagehide', flush)
    return () => {
      element.removeEventListener('scroll', scroll)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [viewport])

  useLayoutEffect(() => {
    window.clearTimeout(pending.current)
    pending.current = undefined
    restore(viewport.current!)
  }, [viewport, resetKey])
}
