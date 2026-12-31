import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'

import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

export function DesktopCapture() {
  const { t } = useTranslation()
  const running = useCaptureStore((state) => state.running)
  const { loaded, state, pending, notice, sdkPreparing, startExport, cancelExport } =
    useDesktopStore(
      useShallow(({ loaded, state, pending, notice, sdkPreparing, startExport, cancelExport }) => ({
        loaded,
        state,
        pending,
        notice,
        sdkPreparing,
        startExport,
        cancelExport,
      })),
    )
  const exportRunning = state.busy && !sdkPreparing
  const status = `desktop.captureStatus.${exportRunning ? state.stage : 'ready'}`
  const exportAction = t(exportRunning ? 'desktop.cancel' : 'desktop.start')
  return (
    <div className="ui-section desktop-card flex items-center gap-4 rounded-[9px] border border-(--color-border) bg-(--color-surface) px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="ui-p desktop-stage m-0 flex items-center gap-2 text-[16px] leading-normal">
          <span className="inline-flex size-4 shrink-0">
            <WSvg
              name={exportRunning ? 'loader-circle' : 'check'}
              size="1em"
              className={`text-(--color-accent) ${exportRunning ? 'animate-spin [animation-duration:900ms]' : ''}`}
            />
          </span>
          <WEllipsis className="min-w-0">{t(`${status}.title`)}</WEllipsis>
        </div>
        <div className="desktop-description mt-1 text-[13px] leading-normal wrap-anywhere text-(--color-muted) max-sm:min-h-[2lh]">
          {t(`${status}.body`)}
        </div>
      </div>
      <WTooltip text={exportAction}>
        <WButton
          className="desktop-export-toggle grid size-9 shrink-0 place-items-center rounded-full border border-(--color-accent) bg-(--color-accent) text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover) data-running:bg-(--color-surface) data-running:text-(--color-accent) data-running:enabled:hover:bg-(--color-surface-hover)"
          disabled={
            !loaded ||
            pending ||
            (running && !state.busy) ||
            !!notice ||
            state.stage === 'closing' ||
            state.stage === 'stopping'
          }
          data-testid={exportAction}
          data-running={exportRunning || undefined}
          onClick={async () => {
            if (exportRunning) await cancelExport()
            else await startExport()
          }}
        >
          <WSvg name={exportRunning ? 'stop' : 'play'} size={20} />
        </WButton>
      </WTooltip>
    </div>
  )
}
