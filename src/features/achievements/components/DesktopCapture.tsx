import { useInterval, useUpdate } from 'ahooks'
import { useTranslation } from 'react-i18next'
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
  const {
    loaded,
    state,
    pending,
    notice,
    launchStartedAt,
    sdk,
    sdkChecked,
    sdkChecking,
    sdkCheckFailed,
    sdkPreparing,
    sdkDeleting,
    settings,
    startExport,
    cancelExport,
    refreshSdk,
  } = useDesktopStore()
  const exportRunning = state.busy && !sdkPreparing
  const status = `desktop.captureStatus.${state.stage}`
  const retryCheck = sdkCheckFailed || sdk?.status === 'incompatible'
  const prepare = sdk && sdk.status !== 'ready' && sdk.status !== 'notApplicable'
  const action = exportRunning
    ? 'desktop.cancel'
    : sdkPreparing
      ? sdk?.status === 'downloading'
        ? 'desktop.sdk.cancelDownload'
        : 'desktop.sdk.stopPreparing'
      : retryCheck
        ? 'desktop.sdk.retry'
        : !prepare
          ? 'desktop.start'
          : sdk.status === 'failed'
            ? 'desktop.sdk.retryPreparation'
            : sdk.status === 'outdated'
              ? 'desktop.sdk.updateStart'
              : sdk.total
                ? 'desktop.sdk.downloadStart'
                : 'desktop.sdk.prepareStart'
  const disabled = sdkPreparing
    ? sdk?.status === 'stopping'
    : !loaded ||
      pending ||
      !!notice ||
      sdkDeleting ||
      (running && !state.busy) ||
      (exportRunning
        ? state.stage === 'closing' || state.stage === 'stopping'
        : sdkChecking || (!sdkChecked && !!settings.gamePath.trim()))
  const stopping = exportRunning || sdkPreparing
  return (
    <div className="desktop-card flex flex-col gap-3 mt-3">
      <div
        className="flex min-h-10 items-center px-1 text-[13px] leading-5 text-(--color-muted) max-sm:min-h-15"
        data-testid="capture-launch-hint"
      >
        {exportRunning ? (
          <div className="min-w-0">
            <div className="desktop-stage flex items-center gap-2 font-medium text-(--color-text)">
              <WSvg
                name="loader-circle"
                size={15}
                className="shrink-0 animate-spin text-(--color-accent)"
              />
              <WEllipsis className="min-w-0">{t(`${status}.title`)}</WEllipsis>
              {launchStartedAt !== null && <LaunchElapsed startedAt={launchStartedAt} />}
            </div>
            <div className="desktop-description wrap-anywhere">{t(`${status}.body`)}</div>
          </div>
        ) : (
          <div className="flex items-start gap-2">
            <WSvg name="info" size={15} className="mt-0.5 shrink-0" />
            <span className="desktop-description wrap-anywhere">{t('capture.launchHint')}</span>
          </div>
        )}
      </div>
      <WButton
        className="desktop-export-toggle inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-(--color-accent) bg-(--color-accent) px-3 py-2 text-sm font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover) data-running:bg-(--color-surface) data-running:text-(--color-accent) data-running:enabled:hover:bg-(--color-surface-hover)"
        disabled={disabled}
        data-testid={
          exportRunning
            ? t(action)
            : sdkPreparing
              ? 'sdk-cancel'
              : retryCheck
                ? 'sdk-check'
                : prepare
                  ? 'sdk-prepare'
                  : t(action)
        }
        data-running={exportRunning || undefined}
        onClick={() =>
          stopping ? cancelExport() : retryCheck ? refreshSdk('verify') : startExport()
        }
      >
        <WSvg name={stopping ? 'stop' : retryCheck ? 'search' : 'play'} size={18} />
        {t(action)}
      </WButton>
    </div>
  )
}
