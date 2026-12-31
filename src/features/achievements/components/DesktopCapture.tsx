import { useInterval, useUpdate } from 'ahooks'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'

import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

function LaunchElapsed({ startedAt }: { startedAt: number }) {
  const { t } = useTranslation()
  const update = useUpdate()
  useInterval(update, 1000)
  const seconds = Math.floor((performance.now() - startedAt) / 1000)
  return (
    <span
      className="shrink-0 text-[13px] whitespace-nowrap text-(--color-muted) tabular-nums"
      data-testid="launch-elapsed"
    >
      {t('desktop.captureStatus.starting.elapsed', { seconds })}
    </span>
  )
}

export function DesktopCapture() {
  const { t } = useTranslation()
  const running = useCaptureStore((state) => state.running)
  const launchStartedAt = useDesktopStore((state) => state.launchStartedAt)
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
    <div className="ui-section desktop-card flex flex-col gap-3 rounded-xl border border-(--color-border) bg-(--color-surface) p-4">
      <div>
        <div className="ui-p desktop-stage m-0 flex flex-wrap items-center gap-x-2 text-[16px] leading-normal">
          <span className="inline-flex min-w-0 items-center gap-2">
            <WSvg
              name={exportRunning ? 'loader-circle' : 'check'}
              size="1em"
              className={`text-(--color-accent) ${exportRunning ? 'animate-spin [animation-duration:900ms]' : ''}`}
            />
            <WEllipsis className="min-w-0">{t(`${status}.title`)}</WEllipsis>
          </span>
          {launchStartedAt !== null && <LaunchElapsed startedAt={launchStartedAt} />}
        </div>
        <div className="desktop-description mt-1 text-[13px] leading-normal wrap-anywhere text-(--color-muted)">
          {t(`${status}.body`)}
        </div>
      </div>
      <WButton
        className="desktop-export-toggle inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-(--color-accent) bg-(--color-accent) px-3 py-2 text-sm font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover) data-running:bg-(--color-surface) data-running:text-(--color-accent) data-running:enabled:hover:bg-(--color-surface-hover)"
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
        <WSvg name={exportRunning ? 'stop' : 'play'} size={18} />
        {exportAction}
      </WButton>
    </div>
  )
}
