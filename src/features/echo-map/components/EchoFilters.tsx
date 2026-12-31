import { useShallow } from 'zustand/react/shallow'
import { mapEchoCosts } from '../domain/types.ts'
import { useScrollMemory } from '#src/lib/useScrollMemory.ts'
import { useMemo, useRef } from 'react'
import { button, Tool } from './controls.tsx'
import { SelectedEchoes } from './SelectedEchoes.tsx'
import { useTranslation } from 'react-i18next'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { WCheckBox } from '#src/components/ui/WCheckBox.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSwitch } from '#src/components/ui/WSwitch.tsx'
import { WMultiSelect } from '#src/components/ui/WMultiSelect.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { selectEchoDefinitions, echoLocationCoverage } from '../domain/explorer-selectors.ts'

function MapDisplayOptions() {
  const { t } = useTranslation()
  const { session, hideLocal, hideOtherFloorEchoes } = useExplorer(
    useShallow(({ session, hideLocal, hideOtherFloorEchoes }) => ({
      session,
      hideLocal,
      hideOtherFloorEchoes,
    })),
  )
  return (
    <div data-testid="map-display-options" className="px-1">
      <WSwitch checked={hideLocal} onCheckedChange={(hideLocal) => session({ hideLocal })}>
        {t('echoMap.fast')}
      </WSwitch>
      <WSwitch
        checked={hideOtherFloorEchoes}
        onCheckedChange={(hideOtherFloorEchoes) => session({ hideOtherFloorEchoes })}
      >
        {t('echoMap.hideOtherFloorEchoes')}
      </WSwitch>
    </div>
  )
}

function CostFilters() {
  const { t } = useTranslation()
  const { costs, toggleCost, resetFilters } = useExplorer(
    useShallow(({ costs, toggleCost, resetFilters }) => ({ costs, toggleCost, resetFilters })),
  )
  return (
    <>
      {mapEchoCosts.map((cost) => (
        <WButton
          key={cost}
          data-selected={costs.includes(cost)}
          className={button + ' min-h-7! px-2! text-xs!'}
          onClick={() => toggleCost(cost)}
        >
          C{cost}
        </WButton>
      ))}
      <Tool
        icon="rotate-ccw"
        text={t('echoMap.reset')}
        className="size-7! border border-(--color-border)"
        onClick={resetFilters}
      />
    </>
  )
}

export function EchoFilters() {
  const { t } = useTranslation()
  const { data, sonatas, costs, echoes, session, toggleEchoes } = useExplorer(
    useShallow(({ data, sonatas, costs, echoes, session, toggleEchoes }) => ({
      data,
      sonatas,
      costs,
      echoes,
      session,
      toggleEchoes,
    })),
  )
  const { stateId, gravity } = useExplorer(
    useShallow(({ stateId, gravity }) => ({ stateId, gravity })),
  )
  const viewport = useRef<HTMLDivElement>(null)
  useScrollMemory(
    viewport,
    (element) => {
      element.scrollTop = useExplorer.getState().listScrollTop
    },
    (listScrollTop) => session({ listScrollTop }),
    JSON.stringify([sonatas, costs]),
  )
  const dataset = data!
  const coverage = useMemo(
    () => echoLocationCoverage(dataset.echoLocations, stateId, gravity, dataset),
    [stateId, gravity, dataset],
  )
  const visible = useMemo(
    () => selectEchoDefinitions(dataset.echoes, sonatas, costs),
    [dataset, sonatas, costs],
  )
  const selected = new Set(echoes)
  const visibleSelectedCount = visible.filter((e) => selected.has(e.id)).length
  return (
    <>
      <WScrollArea className="grid min-h-0 gap-2 px-3 pt-2 [@media(max-height:420px)]:gap-1 [@media(max-height:420px)]:pt-1">
        <MapDisplayOptions />
        <WMultiSelect
          placeholder={t('echoMap.sonata')}
          options={dataset.sonatas}
          values={sonatas}
          onChange={(sonatas) => session({ sonatas })}
        />
        <div className="flex items-center gap-1.5">
          <WCheckBox
            ref={(el) => {
              if (el)
                el.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visible.length
            }}
            onCheckedChange={(checked) =>
              toggleEchoes(checked ? visible.map((e) => e.id) : echoes, checked)
            }
            disabled={!visible.length && !selected.size}
            checked={selected.size > 0 && visibleSelectedCount === visible.length}
          >
            {selected.size} / {visible.length}
          </WCheckBox>
          <div className="flex-1" />
          <CostFilters />
        </div>
      </WScrollArea>
      <div className="relative min-h-[calc(var(--panel-height)+3.75rem)] flex-1 overflow-clip [--panel-height:calc(8.75rem+1px)] [--list-end:calc(var(--panel-height)+0.5rem)] [&>.os-scrollbar-vertical]:bottom-(--panel-height)!">
        <WScrollArea
          ref={viewport}
          scrollbarsInParent
          className="@container h-full scroll-pb-(--list-end) px-2 pt-2"
          data-testid="echo-list"
        >
          {!visible.length && (
            <div className="p-5 text-center text-sm text-(--color-muted)">{t('echoMap.empty')}</div>
          )}
          {visible.map((e) => {
            const stats = coverage.get(e.id)!
            return (
              <WCheckBox
                key={e.id}
                className="flex! h-13 w-full rounded-md! [contain:layout_size] not-first:mt-0.5 has-checked:bg-(--color-selection) [&_.w-checkbox-label]:min-w-0 [&_.w-checkbox-label]:flex-1"
                checked={selected.has(e.id)}
                onCheckedChange={(checked) => toggleEchoes([e.id], checked)}
              >
                <span className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2">
                  <img
                    loading="lazy"
                    src={e.iconUrl}
                    className="row-span-2 size-9 rounded-md bg-(--color-surface-soft) object-contain"
                  />
                  <WEllipsis
                    className="text-sm leading-5 @max-[300px]:col-span-2"
                    autoSize={{ minFontSize: 10, maxFontSize: 14, stepSize: 0.5 }}
                  >
                    {e.name}
                  </WEllipsis>
                  <span className="col-start-2 row-start-2 text-xs text-(--color-muted)">
                    C{e.cost}
                  </span>
                  <WTooltip text={t('echoMap.coverage', { count: stats.stateCount })}>
                    <span
                      data-away={!stats.current}
                      className="col-start-3 row-span-2 text-xs text-(--color-muted) data-[away=true]:font-semibold data-[away=true]:text-(--color-accent) @max-[300px]:row-span-1"
                    >
                      {stats.current} / {stats.total}
                    </span>
                  </WTooltip>
                </span>
              </WCheckBox>
            )
          })}
          <div className="h-(--list-end)" />
        </WScrollArea>
        <SelectedEchoes />
      </div>
    </>
  )
}
