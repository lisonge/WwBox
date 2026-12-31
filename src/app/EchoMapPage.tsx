import { useShallow } from 'zustand/react/shallow'
import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { useEventListener } from 'ahooks'
import { appPath } from '#src/lib/app-path.ts'
import { useExplorer, isCompactMap } from '#src/stores/echo-map/explorer.ts'
import { MapCanvas } from '#src/features/echo-map/components/MapCanvas.tsx'
import { ExportDialog } from '#src/features/echo-map/components/ExportDialog.tsx'
import { EchoMapPanel } from '#src/features/echo-map/components/EchoMapPanel.tsx'
import { useRouteExport } from '#src/stores/echo-map/route-export.ts'
import { panelInsets } from '#src/features/echo-map/map/viewport-padding.ts'

export default function EchoMapPage() {
  const { search } = useLocation(),
    navigate = useNavigate()
  const { token } = useParams()
  const initialToken = useRef(token)
  const [connected, setConnected] = useState(false)
  const { connect, data, resize, panel, compact } = useExplorer(
    useShallow(({ connect, data, resize, panel, compact }) => ({
      connect,
      data,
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
    const disconnect = connect(initialToken.current)
    // Mount the canvas before the first paint, even before the store subscription is active.
    setConnected(true)
    return disconnect
  }, [connect])
  useLayoutEffect(() => {
    if (!connected) return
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
  }, [connected, compact, panel])
  useEffect(() => {
    if (data && token) void navigate(appPath('/map', search), { replace: true })
  }, [data, token, search, navigate])
  return (
    <div
      ref={shell}
      className="relative flex h-full min-w-0 overflow-hidden [--map-bottom:0px] [--map-right:0px]"
      data-testid="echo-map"
    >
      {connected && (
        <>
          <MapCanvas panelRef={panelRef} />
          <EchoMapPanel panelRef={panelRef} />
          {data && <ExportDialog />}
        </>
      )}
    </div>
  )
}
