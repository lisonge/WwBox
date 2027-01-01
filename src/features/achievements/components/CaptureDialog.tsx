import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { useTranslation } from 'react-i18next'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'
import { DesktopCapture } from './DesktopCapture.tsx'
import { GameSettingsCard } from '#src/features/settings/components/GameSettingsCard.tsx'

export function CaptureDialog() {
  const { t } = useTranslation()
  const { open, running, setOpen } = useCaptureStore()
  const feedback = useDelayedLoading(running)
  return (
    <>
      <WDialog
        heading={t('capture.title')}
        closeTestId="close-capture"
        closeBusy={feedback}
        open={open}
        onOpenChange={setOpen}
        className="w-[600px] overflow-hidden"
        data-testid="capture-dialog"
      >
        <WScrollArea className="min-h-0 overflow-auto p-5">
          <GameSettingsCard />
          <DesktopCapture />
        </WScrollArea>
      </WDialog>
    </>
  )
}
