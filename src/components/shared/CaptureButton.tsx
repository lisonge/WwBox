import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { captureAvailable, useCaptureStore } from '#src/stores/achievements/capture.ts'

export function CaptureButton({ onOpenTool }: { onOpenTool: () => void }) {
  const { t } = useTranslation()
  const { running, setOpen } = useCaptureStore()
  return (
    <WButton
      className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-3 text-sm font-medium whitespace-nowrap text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover) narrow:gap-1.5 narrow:px-2 narrow:text-[13px]"
      data-testid={captureAvailable ? 'capture-open' : 'export-tool-intro'}
      data-running={captureAvailable && running}
      onClick={() => (captureAvailable ? setOpen(true) : onOpenTool())}
    >
      <WSvg name="scan" size={18} />
      <span className="narrow:hidden">
        {t(captureAvailable ? 'capture.title' : 'capture.howTo')}
      </span>
      <span className="hidden narrow:inline">{t('capture.short')}</span>
    </WButton>
  )
}
