import type { BusyState } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { captureAvailable } from '#src/lib/environment.ts'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'

export function CaptureButton({
  onOpenTool,
  onCapture,
  loading = false,
  busy,
}: {
  onOpenTool: () => void
  onCapture?: () => void
  loading?: BusyState
  busy?: BusyState
}) {
  const { t } = useTranslation()
  const setOpen = useCaptureStore((s) => s.setOpen)
  const running = useCaptureStore((s) => !!s.running)
  return (
    <WButton
      className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-3 text-sm font-medium whitespace-nowrap text-(--color-on-accent) w-hover:bg-(--color-accent-hover) narrow:gap-1.5 narrow:px-2 narrow:text-[13px]"
      data-testid={captureAvailable ? 'capture-open' : 'export-tool-intro'}
      data-running={captureAvailable && (running || !!loading)}
      loading={loading}
      busy={busy}
      icon="scan"
      iconSize={18}
      onClick={() => {
        if (!captureAvailable) onOpenTool()
        else if (onCapture) onCapture()
        else setOpen(true)
      }}
    >
      <span className="narrow:hidden">
        {t(
          !captureAvailable
            ? 'capture.howTo'
            : onCapture
              ? 'quests.capture.title'
              : 'capture.title',
        )}
      </span>
      <span className="hidden narrow:inline">{t('capture.short')}</span>
    </WButton>
  )
}
