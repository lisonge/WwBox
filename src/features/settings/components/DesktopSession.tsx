import { useDesktopUpdateStore } from '#src/stores/updates/desktop.ts'
import { useFrontendUpdateStore } from '#src/stores/updates/frontend.ts'
import { useEffect } from 'react'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { CaptureDialog } from '#src/features/achievements/components/CaptureDialog.tsx'
import { DesktopCaptureNotice } from '#src/features/achievements/components/DesktopCaptureNotice.tsx'
import { DesktopUpdateDialog } from './DesktopUpdate.tsx'
import { FrontendUpdate } from './FrontendUpdate.tsx'

export default function DesktopSession() {
  const connect = useDesktopStore((state) => state.connect)
  useEffect(connect, [connect])
  useEffect(() => useDesktopUpdateStore.getState().connect(), [])
  useEffect(() => useFrontendUpdateStore.getState().connect(), [])
  return (
    <>
      <CaptureDialog />
      <DesktopCaptureNotice />
      <DesktopUpdateDialog />
      <FrontendUpdate />
    </>
  )
}
