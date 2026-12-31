import { useTranslation } from 'react-i18next'
import { WIconButton } from '#src/components/ui/WIconButton.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { captureAvailable, useCaptureStore } from '#src/stores/achievements/capture.ts'

export function CaptureButton({ onOpenTool }: { onOpenTool: () => void }) {
  const { t } = useTranslation()
  const { running, setOpen } = useCaptureStore()
  return (
    <WTooltip text={t('capture.title')}>
      <WIconButton
        className="text-(--color-accent) narrow:size-8"
        data-testid={captureAvailable ? 'capture-open' : 'export-tool-intro'}
        data-running={captureAvailable && running}
        onClick={() => (captureAvailable ? setOpen(true) : onOpenTool())}
      >
        <WSvg name="scan" size={20} />
      </WIconButton>
    </WTooltip>
  )
}
