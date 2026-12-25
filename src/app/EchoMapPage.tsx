import { useShallow } from 'zustand/react/shallow'
import { useLayoutEffect, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { useTranslation } from 'react-i18next'
import { useEventListener } from 'ahooks'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WLoading } from '#src/components/ui/WLoading.tsx'
import { appPath } from '#src/lib/app-path.ts'
import { useExplorer, isCompactMap } from '#src/stores/echo-map/explorer.ts'
import { MapCanvas } from '#src/features/echo-map/components/MapCanvas.tsx'
import { ExportDialog } from '#src/features/echo-map/components/ExportDialog.tsx'
import { EchoMapPanel } from '#src/features/echo-map/components/EchoMapPanel.tsx'
import { useRouteExport } from '#src/stores/echo-map/route-export.ts'
import { panelInsets } from '#src/features/echo-map/map/viewport-padding.ts'
import { button } from '#src/features/echo-map/components/controls.tsx'

export default function EchoMapPage() {
  const { t } = useTranslation()
  const { search } = useLocation(),
    navigate = useNavigate()
  const { version, payload } = useParams()
  const initial = useRef({ search, version, payload })
  const { connect, data, failed, reload, resize, panel, compact } = useExplorer(
    useShallow(({ connect, data, failed, reload, resize, panel, compact }) => ({
      connect,
      data,
      failed,
      reload,
      resize,
      panel,
      compact,
    })),
  )
  const shell = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const connectExport = useRouteExport((s) => s.connect)
  useEffect(connectExport, [connectExport])
  useEventListener('resize', () => resize(isCompactMap()))
  useLayoutEffect(() => {
    const root = shell.current!
    const dock = panelRef.current
    const visual = window.visualViewport
    function measure() {
      const frame = root.getBoundingClientRect()
      const keyboard =
        visual && visual.scale === 1
          ? Math.max(
              0,
              root.parentElement!.getBoundingClientRect().bottom - visual.height - visual.offsetTop,
            )
          : 0
      root.style.maxHeight =
        keyboard > 0 ? Math.max(0, root.parentElement!.clientHeight - keyboard) + 'px' : ''
      const { bottom, right } = panelInsets(
        frame.width,
        compact && panel ? dock?.getBoundingClientRect() : undefined,
      )
      root.style.setProperty('--map-bottom', bottom + 'px')
      root.style.setProperty('--map-right', right + 'px')
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (dock) observer.observe(dock)
    visual?.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      visual?.removeEventListener('resize', measure)
    }
  }, [data, compact, panel])
  useEffect(() => connect(initial.current), [connect])
  useEffect(() => {
    if (data && (version || new URLSearchParams(search).has('share')))
      void navigate(appPath('/map', search), { replace: true })
  }, [data, version, search, navigate])
  return (
    <div
      ref={shell}
      className="relative flex h-full min-w-0 overflow-hidden [--map-bottom:0px] [--map-right:0px]"
      data-testid="echo-map"
    >
      {!data ? (
        <div className="grid flex-1 place-items-center">
          {failed ? (
            <WButton className={button} onClick={reload}>
              {t('echoMap.retry')}
            </WButton>
          ) : (
            <WLoading />
          )}
        </div>
      ) : (
        <>
          <MapCanvas panelRef={panelRef} />
          <EchoMapPanel panelRef={panelRef} />
          <ExportDialog />
        </>
      )}
    </div>
  )
}
