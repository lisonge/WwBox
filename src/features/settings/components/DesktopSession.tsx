import { useDesktopUpdateStore } from '#src/stores/updates/desktop.ts'
import { useFrontendUpdateStore } from '#src/stores/updates/frontend.ts'
import { useEffect } from 'react'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { CaptureDialog } from '#src/features/achievements/components/CaptureDialog.tsx'
import { LogsExportDialog } from '#src/components/shared/LogsExportDialog.tsx'
import { DesktopUpdateDialog } from './DesktopUpdate.tsx'
import { FrontendUpdate } from './FrontendUpdate.tsx'
import { GameInstallDialog } from './GameInstallDialog.tsx'

export default function DesktopSession() {
  const connect = useDesktopStore((state) => state.connect)
  useEffect(connect, [connect])
  useEffect(() => useDesktopUpdateStore.getState().connect(), [])
  useEffect(() => useFrontendUpdateStore.getState().connect(), [])
  return (
    <>
      <CaptureDialog />
      <LogsExportDialog />
      <GameInstallDialog />
      <DesktopUpdateDialog />
      <FrontendUpdate />
    </>
  )
}
