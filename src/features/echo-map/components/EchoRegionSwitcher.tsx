import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WOption } from '#src/components/ui/WOption.tsx'
import { WSelect } from '#src/components/ui/WSelect.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { echoRegionGroups } from '../domain/echo-regions.ts'
import { currentSection } from '../domain/map-controls.ts'
import { button, Tool } from './controls.tsx'

export function EchoRegionSwitcher() {
  const { t } = useTranslation()
  const { data, echoes, stateId, viewport, navigateEchoRegion } = useExplorer(
    useShallow(({ data, echoes, stateId, viewport, navigateEchoRegion }) => ({
      data,
      echoes,
      stateId,
      viewport,
      navigateEchoRegion,
    })),
  )
  const groups = useMemo(() => echoRegionGroups(data!, echoes), [data, echoes])
  const regions = groups.flatMap((group) => group.entries)
  if (!regions.length) return null
  const state = data!.states.find((s) => s.id === stateId)!
  const section = currentSection(data!, state, viewport?.visibleCenter ?? viewport?.center)
  const index = regions.findIndex((r) => r.id === section?.id)
  const current = regions[index]
  if (regions.length === 1 && current) return null
  const previous = regions.at(index <= 0 ? -1 : index - 1)!
  const next = regions[(index + 1) % regions.length]
  return (
    <div
      data-testid="echo-regions"
      className="flex gap-2 px-2 pb-2 [&_.w-select-options]:max-h-[min(70dvh,calc(var(--w-popover-height)-2px))]"
    >
      {regions.length === 1 ? (
        <WButton className={button + ' w-full min-w-0'} onClick={() => navigateEchoRegion(next)}>
          <WSvg name="map-pin" size={16} />
          <WEllipsis>{next.name}</WEllipsis>
          <span className="text-(--color-muted) tabular-nums">{next.count}</span>
        </WButton>
      ) : (
        <>
          <Tool
            icon="arrow-left"
            text={t('echoMap.previousRegion', { name: previous.name })}
            className="border border-(--color-border)"
            onClick={() => navigateEchoRegion(previous)}
          />
          <WSelect
            className="flex-1 [--select-justify:center]"
            placement="top"
            value={current?.id ?? ''}
            onValueChange={(id) => navigateEchoRegion(regions.find((r) => r.id === id)!)}
            triggerContent={
              <>
                <WEllipsis>{current?.name ?? t('echoMap.echoDistribution')}</WEllipsis>
                {current && (
                  <span className="text-(--color-muted) tabular-nums">{current.count}</span>
                )}
                <WSvg
                  name="chevron-down"
                  size={14}
                  className="group-data-[expanded=true]/select:rotate-180"
                />
              </>
            }
          >
            {groups.flatMap(({ id, name, entries }, i) => [
              i > 0 && <div key={'divider-' + i} className="my-1 h-px bg-(--color-border)" />,
              entries.length > 1 && (
                <div key={id} className="px-3 pt-2 pb-1 text-xs text-(--color-muted)">
                  <WEllipsis>{name}</WEllipsis>
                </div>
              ),
              ...entries.map((region) => (
                <WOption key={region.id} value={region.id}>
                  <span className="flex items-center justify-between gap-3">
                    <WEllipsis>{region.name}</WEllipsis>
                    <span className="text-xs text-(--color-muted) tabular-nums">
                      {region.count}
                    </span>
                  </span>
                </WOption>
              )),
            ])}
          </WSelect>
          <Tool
            icon="arrow-right"
            text={t('echoMap.nextRegion', { name: next.name })}
            className="border border-(--color-border)"
            onClick={() => navigateEchoRegion(next)}
          />
        </>
      )}
    </div>
  )
}
