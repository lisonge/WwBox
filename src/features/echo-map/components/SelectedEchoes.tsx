import { useRef, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { useOverlayPresence } from '#src/components/ui/useOverlayPresence.ts'
import { RouteActions } from './RouteActions.tsx'
import { EchoRegionSwitcher } from './EchoRegionSwitcher.tsx'

function FloatingActions({ open, children }: { open: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const { present, content } = useOverlayPresence(open, ref, children)
  if (!present) return null
  return (
    <div
      ref={ref}
      data-open={open}
      inert={!open}
      className="absolute inset-x-0 bottom-0 z-10 border-t border-(--color-border) bg-(--color-surface) transition-[translate,opacity] duration-200 ease-out data-[open=false]:translate-y-full data-[open=false]:opacity-0 data-[open=false]:ease-in motion-reduce:transition-none starting:translate-y-full starting:opacity-0"
    >
      {content}
    </div>
  )
}

export function SelectedEchoes() {
  const { data, echoes, toggleEchoes } = useExplorer(
    useShallow(({ data, echoes, toggleEchoes }) => ({ data, echoes, toggleEchoes })),
  )
  const byId = useMemo(() => new Map(data!.echoes.map((e) => [e.id, e])), [data])
  return (
    <FloatingActions open={!!echoes.length}>
      <WScrollArea data-testid="selected-echoes" className="h-13">
        <div className="flex w-max gap-1.5 p-2">
          {echoes.map((id) => {
            const e = byId.get(id)!
            return (
              <WTooltip key={id} text={e.name}>
                <WButton
                  className="size-9 rounded-md bg-(--color-selection) hover:opacity-70"
                  onClick={() => toggleEchoes([id], false)}
                >
                  <img src={e.iconUrl} className="size-full object-contain" />
                </WButton>
              </WTooltip>
            )
          })}
        </div>
      </WScrollArea>
      <EchoRegionSwitcher />
      <RouteActions />
    </FloatingActions>
  )
}
