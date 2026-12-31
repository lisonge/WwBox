import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { useTranslation } from 'react-i18next'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'
import { DesktopCapture } from './DesktopCapture.tsx'
import { GameSettingsCard } from '#src/features/settings/components/GameSettingsCard.tsx'

export function CaptureDialog() {
  const { t } = useTranslation()
  const { open, running, setOpen } = useCaptureStore()
  return (
    <>
      <WDialog
        heading={t('capture.title')}
        closeTestId="close-capture"
        closeDisabled={running}
        open={open}
        onOpenChange={setOpen}
        className="w-[600px] overflow-hidden"
        data-testid="capture-dialog"
      >
        <WScrollArea className="min-h-0 overflow-auto p-5">
          <GameSettingsCard />
          <div
            className="my-3 flex items-start gap-2 px-1 text-[13px] leading-5 text-(--color-muted)"
            data-testid="capture-launch-hint"
          >
            <WSvg name="info" size={15} className="mt-0.5 shrink-0" />
            <span>{t('capture.launchHint')}</span>
          </div>
          <DesktopCapture />
        </WScrollArea>
      </WDialog>
    </>
  )
}
