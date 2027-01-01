import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useShallow } from 'zustand/react/shallow'
import { useDeferredValue, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { WLoading } from '#src/components/ui/WLoading.tsx'
import { useEventListener } from 'ahooks'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { getSidebarWidth, clampSidebarWidth, getSidebarViewport } from '#src/lib/sidebar-width.ts'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { EchoFilters } from './EchoFilters.tsx'
import { primary, Tool } from './controls.tsx'

function PanelLoading() {
  const loading = useDelayedLoading(true)
  return (
    <div className="m-auto" data-testid="map-data-loading">
      {loading === 'visible' && <WLoading />}
    </div>
  )
}

export function EchoMapPanel({ panelRef }: { panelRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation()
  const { panel, setPanelOpen, compact } = useExplorer(
    useShallow(({ panel, setPanelOpen, compact }) => ({ panel, setPanelOpen, compact })),
  )
  const [width, resize] = useState(() =>
    clampSidebarWidth(
      useExplorer.getState().panelWidth ?? getSidebarWidth(null, getSidebarViewport()),
      window.innerWidth - 64,
    ),
  )
  const [infoOpen, setInfoOpen] = useState(false)
  const { ready, failed, reload, share } = useExplorer(
    useShallow((s) => ({ ready: !!s.data, failed: s.failed, reload: s.reload, share: s.share })),
  )
  const showFilters = useDeferredValue(ready)
  const drag = useRef<number | null>(null)
  useEventListener('resize', () => resize((w) => clampSidebarWidth(w, window.innerWidth - 64)))
  return (
    <div
      data-expanded={panel}
      style={compact ? undefined : { width }}
      className={
        'absolute right-0 bottom-0 z-30 flex flex-col transition-transform duration-300 ease-out motion-reduce:transition-none max-[500px]:[&_.echo-heading]:h-11 ' +
        (compact
          ? 'left-0 h-[58%] min-h-[min(100%,410px)] rounded-t-xl data-[expanded=false]:translate-y-full [@media(min-width:500px)_and_(max-height:500px)]:left-auto [@media(min-width:500px)_and_(max-height:500px)]:h-full [@media(min-width:500px)_and_(max-height:500px)]:w-[min(56%,360px)] [@media(min-width:500px)_and_(max-height:500px)]:rounded-none [@media(min-width:500px)_and_(max-height:500px)]:data-[expanded=false]:translate-y-0 [@media(min-width:500px)_and_(max-height:500px)]:data-[expanded=false]:translate-x-full'
          : 'top-0 data-[expanded=false]:translate-x-full')
      }
    >
      {!compact && (
        <WTooltip text={t(panel ? 'echoMap.collapsePanel' : 'echoMap.expandPanel')}>
          <WButton
            data-testid="map-panel-toggle"
            data-collapsed={!panel}
            className="group absolute top-[max(10px,env(safe-area-inset-top))] right-[calc(100%+max(12px,env(safe-area-inset-right)))] grid size-9 place-items-center rounded-md bg-(--color-surface) text-(--color-accent) shadow-sm hover:bg-(--color-surface-hover)"
            onClick={() => setPanelOpen(!panel)}
          >
            <WSvg
              name="chevron-right"
              size={18}
              className="transition-transform duration-300 group-data-[collapsed=true]:rotate-180 motion-reduce:transition-none"
            />
          </WButton>
        </WTooltip>
      )}
      <div
        ref={panelRef}
        data-map-panel=""
        data-expanded={panel}
        inert={!panel}
        className={
          'relative flex min-h-0 flex-1 flex-col rounded-[inherit] border-(--color-border) bg-(--color-surface) transition-[visibility] duration-300 data-[expanded=false]:invisible motion-reduce:transition-none ' +
          (compact ? 'pb-[env(safe-area-inset-bottom)] shadow-xl' : 'border-l')
        }
      >
        <div className="echo-heading flex h-14 shrink-0 items-center gap-1 border-b border-(--color-border) px-3 [@media(max-height:420px)]:h-9">
          <div className="min-w-0 truncate pl-1 text-lg font-semibold">{t('echoMap.title')}</div>
          <Tool
            icon="info"
            data-testid="map-info"
            text={t('echoMap.infoTitle')}
            onClick={() => setInfoOpen(true)}
          />
          {compact && (
            <Tool
              icon="x"
              text={t('common.close')}
              className="ml-auto"
              onClick={() => setPanelOpen(false)}
            />
          )}
        </div>
        <WDialog
          open={infoOpen}
          onOpenChange={setInfoOpen}
          heading={t('echoMap.infoTitle')}
          closeOnBackdrop
          className="w-[480px]"
        >
          <WScrollArea className="min-h-0 overflow-auto">
            <div className="space-y-5 p-5 text-sm leading-relaxed wrap-anywhere">
              <div className="space-y-2">
                <div className="font-semibold">{t('echoMap.infoUsageTitle')}</div>
                <div>{t('echoMap.infoUsage')}</div>
              </div>
              <div className="space-y-2">
                <div className="font-semibold">{t('echoMap.infoScopeTitle')}</div>
                <div>{t('echoMap.infoScope')}</div>
              </div>
            </div>
          </WScrollArea>
          <div className="shrink-0 border-t border-(--color-border) px-5 py-4">
            <WButton
              className={primary + ' w-full'}
              data-testid="map-info-share"
              disabled={!ready}
              onClick={() => {
                setInfoOpen(false)
                share()
              }}
            >
              <WSvg name="link" size={16} />
              {t('echoMap.share')}
            </WButton>
          </div>
        </WDialog>
        {showFilters ? (
          <EchoFilters />
        ) : failed ? (
          <WButton
            className="m-auto text-(--color-accent)"
            data-testid="map-data-retry"
            onClick={reload}
          >
            {t('common.retry')}
          </WButton>
        ) : (
          <PanelLoading />
        )}
        <div
          data-testid="map-panel-resize"
          className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none hover:bg-(--color-selection) sidebar-overlay:hidden"
          onPointerDown={(e) => {
            drag.current = e.clientX + width
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (drag.current !== null)
              resize(clampSidebarWidth(drag.current - e.clientX, innerWidth - 64))
          }}
          onLostPointerCapture={() => {
            drag.current = null
            useExplorer.getState().session({ panelWidth: width })
          }}
        />
      </div>
    </div>
  )
}
