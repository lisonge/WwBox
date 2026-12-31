import { useShallow } from 'zustand/react/shallow'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { createMapController } from '../map/controller.ts'
import { hasGravityMap } from '../domain/gravity.ts'
import { currentSection, navigationOptions, mapStateName } from '../domain/map-controls.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { PointDetails } from './PointDetails.tsx'
import { MapShareDialog } from './MapShare.tsx'
import { FloorSwitcher } from './FloorSwitcher.tsx'
import { WCascader } from '#src/components/ui/WCascader.tsx'
import { Tool, button } from './controls.tsx'

const mapReadout =
  'flex h-7 w-28 shrink-0 items-center justify-center rounded-md bg-(--color-surface) text-[11px] whitespace-nowrap tabular-nums shadow-sm'
const scaleTool = 'size-7! grow [&_svg]:size-4'

function MapNavigation() {
  const { t } = useTranslation()
  const { data, stateId, gravity, levelId, view, navigate, viewport } = useExplorer(
    useShallow(({ data, stateId, gravity, levelId, view, navigate, viewport }) => ({
      data,
      stateId,
      gravity,
      levelId,
      view,
      navigate,
      viewport,
    })),
  )
  const d = data!,
    state = d.states.find((s) => s.id === stateId)!
  const section = currentSection(d, state, viewport?.visibleCenter ?? viewport?.center)
  const options = useMemo(() => navigationOptions(d), [d])
  return (
    <>
      <WCascader
        className="min-w-0 max-w-48 shadow-sm"
        label={section?.name ?? mapStateName(d, stateId)}
        initialPath={section?.path}
        options={options}
        onSelect={navigate}
      />
      {hasGravityMap(state) && (
        <WButton
          data-testid="gravity"
          data-selected={gravity === 2}
          className={button + ' min-w-0 shadow-sm'}
          onClick={() => view({ stateId, levelId, gravity: gravity === 1 ? 2 : 1 })}
        >
          <WSvg name="gravity-direction" className={gravity === 2 ? 'rotate-180' : ''} size={18} />
          <span className="truncate">
            {t(gravity === 1 ? 'echoMap.normal' : 'echoMap.reverse')}
          </span>
        </WButton>
      )}
    </>
  )
}
export function MapCanvas({ panelRef }: { panelRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation()
  const ready = useExplorer((s) => !!s.data)
  const { panel, setPanelOpen, share, scale, compact } = useExplorer(
    useShallow(({ panel, setPanelOpen, share, scale, compact }) => ({
      panel,
      setPanelOpen,
      share,
      scale,
      compact,
    })),
  )
  const ref = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const ctrl = useRef<ReturnType<typeof createMapController> | null>(null)
  const [groups, showGroups] = useState<string[]>([])
  const coordinates = useRef<HTMLDivElement>(null)
  const [failed, report] = useState(false)
  useLayoutEffect(() => {
    const map = createMapController({
      target: ref.current!,
      anchor: anchor.current!,
      store: useExplorer,
      panelRect: () => panelRef.current?.getBoundingClientRect(),
      // Pointer movement only changes the coordinate readout.
      updateXY(xy) {
        coordinates.current!.textContent = xy.join(' · ')
      },
      report,
      showGroups,
    })
    ctrl.current = map
    return () => map.dispose()
  }, [panelRef])
  return (
    <div className="relative min-h-0 min-w-0 flex-1 isolate overflow-hidden bg-[#081523]">
      <div
        ref={ref}
        data-testid="echo-canvas"
        className="absolute top-0 left-0 origin-top-left mix-blend-screen"
        style={{
          width: 10000 / scale + '%',
          height: 10000 / scale + '%',
          transform: 'scale(' + scale / 100 + ')',
        }}
      />
      <span ref={anchor} className="pointer-events-none absolute size-0" />
      <div className="pointer-events-none absolute top-[max(10px,env(safe-area-inset-top))] right-[calc(var(--map-right)+max(12px,env(safe-area-inset-right)))] bottom-[calc(var(--map-bottom)+max(10px,env(safe-area-inset-bottom)))] left-[max(12px,env(safe-area-inset-left))] flex flex-col items-start gap-2">
        {(!compact || !panel) && (
          <div className="pointer-events-auto flex max-w-full shrink-0 gap-1.5">
            {compact && (
              <Tool
                data-testid="map-open"
                icon="menu"
                text={t('echoMap.title')}
                className="shadow-sm"
                onClick={() => setPanelOpen(true)}
              />
            )}
            {ready && (
              <>
                <MapNavigation />
                <Tool
                  icon="link"
                  data-testid="share-map"
                  text={t('echoMap.share')}
                  className="shadow-sm"
                  onClick={share}
                />
              </>
            )}
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-1.5">
          {ready && <FloorSwitcher groups={groups} />}
          <div ref={coordinates} className={mapReadout} />
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          <div className={mapReadout}>
            <Tool
              icon="minus"
              className={scaleTool}
              data-testid="scale-down"
              text={t('echoMap.zoomOut')}
              disabled={scale <= 50}
              onClick={() => ctrl.current?.scale(scale - 5)}
            />
            <WTooltip text={t('echoMap.reset')}>
              <WButton
                className="h-full w-10"
                data-testid="canvas-scale"
                onClick={() => ctrl.current?.scale(100)}
              >
                {scale}%
              </WButton>
            </WTooltip>
            <Tool
              icon="plus"
              className={scaleTool}
              data-testid="scale-up"
              text={t('echoMap.zoomIn')}
              disabled={scale >= 150}
              onClick={() => ctrl.current?.scale(scale + 5)}
            />
          </div>
          {failed && (
            <Tool
              icon="refresh-cw"
              className={scaleTool}
              text={t('echoMap.retry')}
              onClick={() => ctrl.current?.retry()}
            />
          )}
        </div>
      </div>
      {ready && <PointDetails anchor={anchor} />}
      <MapShareDialog />
    </div>
  )
}
