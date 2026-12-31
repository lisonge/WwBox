import { lazy, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useExportToolStore } from '#src/stores/export-tool.ts'
import { captureAvailable, useCaptureStore } from '#src/stores/achievements/capture.ts'
import { routeModules, viewerDownloadRequested } from './route-modules.ts'

const Viewer = lazy(routeModules.achievements)

export default function ViewerRoute() {
  const location = useLocation()
  const navigate = useNavigate()
  const downloadRequested = viewerDownloadRequested(location.search)

  useEffect(() => useExportToolStore.getState().closeDownload, [])
  useEffect(() => {
    if (!downloadRequested) return
    const params = new URLSearchParams(location.search)
    params.delete('download')
    const search = params.toString()
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash },
      { replace: true },
    )
    if (captureAvailable) useCaptureStore.getState().setOpen(true)
    else useExportToolStore.getState().confirmDownload()
  }, [downloadRequested, location, navigate])

  return downloadRequested ? null : <Viewer />
}
