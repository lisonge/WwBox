import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { useDesktopUpdateStore } from '#src/stores/updates/desktop.ts'
import { useFrontendUpdateStore } from '#src/stores/updates/frontend.ts'
import { captureAvailable } from '#src/lib/environment.ts'
import release from '#src/lib/release.ts'
import { updateNotesForLanguage } from '#src/lib/update-notes.ts'

const buttonClass =
  'rounded-md border border-(--color-border) px-3 py-2 w-hover:bg-(--color-surface-hover)'
const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1)

export function DesktopUpdate() {
  const { t } = useTranslation()
  const { offer, manualChecking, check, reveal } = useDesktopUpdateStore()
  const checking = useDelayedLoading(manualChecking)
  const frontend = useFrontendUpdateStore()
  const frontendAvailable =
    frontend.state?.status === 'ready' || frontend.state?.status === 'downloading'
  const available = !!offer || frontendAvailable
  if (!captureAvailable) return null
  return (
    <WTooltip text={t(available ? 'desktop.update.available' : 'desktop.update.check')}>
      <WButton
        className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--color-muted) w-hover:bg-(--color-surface-hover) w-hover:text-(--color-text)"
        data-testid="desktop-check-update"
        loading={checking}
        icon="refresh-cw"
        loadingIcon="refresh-cw"
        onClick={() =>
          offer ? reveal() : frontendAvailable ? frontend.reveal() : void check(true)
        }
      >
        {available && (
          <span
            className="absolute top-1 right-1 size-1.5 rounded-full bg-(--color-accent)"
            data-testid="desktop-update-available"
          />
        )}
      </WButton>
    </WTooltip>
  )
}

export function DesktopUpdateDialog() {
  const { t, i18n } = useTranslation()
  const { offer, open, status, received, total, hide, defer, dismiss, download, restart } =
    useDesktopUpdateStore()
  const busy = useDesktopStore(({ state, pending }) => state.busy || pending)
  const blocked = useDelayedLoading(open && busy)
  const cancelling = useDelayedLoading(status === 'cancelling')
  const restarting = useDelayedLoading(status === 'restarting')
  const latest = offer?.release
  const progress =
    total !== null && total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : 0
  const ready = status === 'ready' || status === 'restarting'
  const installAllowed = window.__WUWA_HOST__?.nativeInstallAllowed !== false
  const downloading = status === 'downloading' || status === 'cancelling'
  return (
    <WDialog
      open={open && !!offer}
      onOpenChange={(value) => {
        if (!value) hide()
      }}
      heading={t('desktop.update.available')}
      className="w-[480px] max-w-[calc(100%-32px)]"
      data-testid="desktop-update-details"
      closeTestId="desktop-update-close"
    >
      <div className="shrink-0 px-5 pt-4 text-sm text-(--color-muted)">
        {window.__WUWA_HOST__?.nativeVersion ?? release.nativeVersion} → {latest?.version}
      </div>
      <div className="shrink-0 px-5 pt-4 text-sm font-medium">{t('desktop.update.notes')}</div>
      <WScrollArea className="mx-5 mt-2 min-h-0 max-h-[min(36dvh,280px)] text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {latest?.history?.length ? (
          <div className="space-y-4 pr-3">
            {[latest, ...latest.history].map(({ version, notes }) => (
              <div key={version} data-testid="desktop-update-entry">
                <div className="mb-1 font-medium">v{version}</div>
                <div>{updateNotesForLanguage(notes, i18n.language)}</div>
              </div>
            ))}
          </div>
        ) : (
          updateNotesForLanguage(latest?.notes, i18n.language)
        )}
      </WScrollArea>
      <div className="shrink-0 space-y-4 p-5 text-sm">
        <div className="flex h-12 flex-col justify-center text-xs text-(--color-muted)">
          {!installAllowed && !ready && !downloading && (
            <div
              className="text-xs text-(--color-muted)"
              data-testid="desktop-update-install-disabled"
            >
              {t('desktop.update.debugInstallDisabled')}
            </div>
          )}
          {(downloading || ready) && (
            <div data-testid="desktop-update-status">
              <div data-testid="desktop-update-progress">
                {downloading && total !== null && total > 0 && (
                  <div
                    className="mb-2 h-1.5 overflow-hidden rounded-full bg-(--color-surface-soft)"
                    data-testid="desktop-update-progress-bar"
                  >
                    <div
                      className="h-full rounded-full bg-(--color-accent) transition-[width]"
                      style={{ width: progress + '%' }}
                    />
                  </div>
                )}
                <div className="text-xs text-(--color-muted)">
                  {status === 'cancelling'
                    ? t('desktop.update.cancelling')
                    : ready
                      ? t(
                          !installAllowed
                            ? 'desktop.update.debugInstallDisabled'
                            : blocked === 'visible'
                              ? 'desktop.update.busy'
                              : 'desktop.update.downloaded',
                        )
                      : total !== null && total > 0
                        ? t('desktop.update.progress', {
                            percent: progress,
                            current: megabytes(received),
                            total: megabytes(total),
                          })
                        : t('desktop.update.received', { current: megabytes(received) })}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {downloading ? (
            <WButton
              className={buttonClass}
              loading={cancelling}
              data-testid="desktop-update-cancel"
              onClick={() => void dismiss()}
            >
              {t('desktop.update.cancelDownload')}
            </WButton>
          ) : (
            <>
              <WButton className={buttonClass} onClick={() => void defer()}>
                {t('desktop.update.later')}
              </WButton>
              <WButton
                className="rounded-md bg-(--color-accent) px-3 py-2 text-(--color-on-accent) w-hover:bg-(--color-accent-hover)"
                data-testid="desktop-update-action"
                disabled={ready && !installAllowed}
                busy={ready && blocked}
                loading={restarting}
                onClick={() => void (ready ? restart() : download())}
              >
                {t(
                  ready
                    ? 'desktop.update.restart'
                    : status === 'failed'
                      ? 'desktop.update.retry'
                      : 'desktop.update.download',
                )}
              </WButton>
            </>
          )}
        </div>
      </div>
    </WDialog>
  )
}
