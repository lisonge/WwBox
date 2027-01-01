import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useShallow } from 'zustand/react/shallow'
import { useRef, useState } from 'react'
import { useInViewport } from 'ahooks'
import { useTranslation } from 'react-i18next'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { mapRouteGroups, nearbyFloors } from '../domain/map-controls.ts'
import { floorTooltipLabel, shortFloorName } from '../domain/game-text.ts'

export function FloorSwitcher({ groups }: { groups: string[] }) {
  const { t } = useTranslation()
  const { data, stateId, levelId, floorRequest, floorList, session, requestFloor } = useExplorer(
    useShallow(({ data, stateId, levelId, floorRequest, floorList, session, requestFloor }) => ({
      data,
      stateId,
      levelId,
      floorRequest,
      floorList,
      session,
      requestFloor,
    })),
  )
  const routeFloors = useExplorer(
    useShallow((s) => new Set(mapRouteGroups(s.plan, s).map((g) => g.levelId))),
  )
  const loading = useDelayedLoading(floorRequest?.status === 'loading' && floorRequest.id)
  const selected = useRef<HTMLButtonElement>(null)
  const [, visibleRatio] = useInViewport(selected, { threshold: 0.5 })
  const [previewing, setPreviewing] = useState(false)
  const state = data!.states.find((s) => s.id === stateId)!
  const displayed = nearbyFloors(state, groups, levelId, floorRequest?.id)
  if (!displayed.length) return null
  function row(id: string | null, name: string, group = '', disabled = false) {
    const current = !floorList && id !== null && id === levelId
    const requestStatus = floorRequest?.id === id ? floorRequest.status : undefined
    const status = requestStatus === 'loading' && loading !== 'visible' ? undefined : requestStatus
    const label = shortFloorName(group, name)
    const hint = [
      floorTooltipLabel(group, name),
      status && t(status === 'error' ? 'echoMap.floorLoadFailed' : 'echoMap.loading'),
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <WTooltip
        key={id ?? 'base'}
        pinned={current && (visibleRatio ?? 0) >= 0.5 && !previewing}
        onOpenChange={current ? undefined : setPreviewing}
        text={floorList && !status ? '' : hint}
        placement="right"
        delay={0}
      >
        <WButton
          ref={current ? selected : undefined}
          data-floor={id ?? 'base'}
          disabled={disabled}
          data-status={requestStatus}
          data-selected={id === levelId}
          busy={requestStatus === 'loading' && loading}
          onClick={() => requestFloor(id)}
          className="relative flex w-full items-center gap-1.5 overflow-hidden rounded-md px-2 text-sm w-hover:bg-(--color-surface-hover) data-[selected=true]:bg-(--color-selection) data-[selected=true]:text-(--color-accent)"
        >
          <span className="grid h-9 w-5 shrink-0 place-items-center transition-[height] duration-200 ease-out group-data-[expanded=true]/floors:h-8 motion-reduce:transition-none">
            <WSvg
              name={
                status === 'loading'
                  ? 'loader-circle'
                  : status === 'error'
                    ? 'refresh-cw'
                    : id
                      ? 'floor'
                      : 'map-surface'
              }
              size={!floorList && !status ? 20 : 18}
              className={status === 'loading' ? 'animate-spin' : ''}
            />
          </span>
          <WEllipsis
            className="flex-auto text-left opacity-0 transition-opacity duration-150 group-data-[expanded=true]/floors:opacity-100 motion-reduce:transition-none"
            placement="right"
            tooltipText={floorList && !status ? hint : ''}
            tooltipDelay={0}
          >
            {label}
          </WEllipsis>
          {routeFloors.has(id) && (
            <WSvg
              name="route"
              size={16}
              className="absolute top-0 right-0 rounded-full bg-(--color-surface) p-px text-(--color-gold) group-data-[expanded=true]/floors:static group-data-[expanded=true]/floors:bg-transparent group-data-[expanded=true]/floors:p-0"
            />
          )}
        </WButton>
      </WTooltip>
    )
  }
  return (
    <div
      data-expanded={floorList}
      className="group/floors grid min-h-0 w-max grid-cols-[42px_0fr] grid-rows-[minmax(0,1fr)] transition-[grid-template-columns] duration-200 ease-out data-[expanded=true]:grid-cols-[130px_1fr] motion-reduce:transition-none"
    >
      <div
        data-testid="floor-switcher"
        className="pointer-events-auto col-span-full flex min-h-0 min-w-0 max-w-[min(52vw,300px)] flex-col overflow-hidden rounded-lg border border-(--color-border) bg-(--color-surface) shadow-md"
      >
        <div className="shrink-0 px-0.5 pt-0.5 transition-[padding] duration-200 ease-out group-data-[expanded=true]/floors:px-1 group-data-[expanded=true]/floors:pt-1 motion-reduce:transition-none">
          {row(null, t('echoMap.baseMap'))}
        </div>
        <WScrollArea className="min-h-0 px-0.5 transition-[padding] duration-200 ease-out group-data-[expanded=true]/floors:px-1 motion-reduce:transition-none">
          {displayed.map((g) => (
            <div
              key={g.id}
              data-floor-group={g.id}
              className="flow-root before:mx-1.5 before:my-[5px] before:block before:h-px before:bg-(--color-border)"
            >
              {displayed.length > 1 &&
                (g.floors.length !== 1 || g.floors[0].name.trim() !== g.name.trim()) && (
                  <div className="grid grid-rows-[0fr] overflow-hidden opacity-0 transition-[grid-template-rows,opacity] duration-200 ease-out group-data-[expanded=true]/floors:grid-rows-[1fr] group-data-[expanded=true]/floors:opacity-100 motion-reduce:transition-none">
                    <WEllipsis
                      className="min-h-0 px-2 text-xs leading-5 font-medium text-(--color-muted)"
                      placement="right"
                      tooltipDelay={0}
                    >
                      {g.name}
                    </WEllipsis>
                  </div>
                )}
              {g.floors.map((f) => row(f.id, f.name, g.name, !f.tiles.length))}
            </div>
          ))}
        </WScrollArea>
        <WTooltip
          text={t(floorList ? 'echoMap.collapseFloors' : 'echoMap.expandFloors')}
          onOpenChange={setPreviewing}
          placement="right"
        >
          <WButton
            data-testid="floor-style"
            className="mt-[5px] grid h-[34px] shrink-0 place-items-center border-t border-(--color-border) bg-(--color-surface-soft) text-(--color-accent) hover:bg-(--color-surface-hover) focus-visible:-outline-offset-2"
            onClick={() => session({ floorList: !floorList })}
          >
            <WSvg
              name="chevrons-right"
              size={20}
              className="transition-transform duration-200 ease-out group-data-[expanded=true]/floors:rotate-180 motion-reduce:transition-none"
            />
          </WButton>
        </WTooltip>
      </div>
    </div>
  )
}
