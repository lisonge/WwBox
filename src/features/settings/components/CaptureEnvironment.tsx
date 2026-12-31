import { useTranslation } from 'react-i18next'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { useState } from 'react'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { useDesktopStore } from '#src/stores/desktop.ts'

export function CaptureEnvironment({ capture = false }: { capture?: boolean }) {
  const { t } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const {
    sdk,
    channel,
    sdkHasFiles,
    sdkChecking,
    sdkCheckFailed,
    sdkCheckError,
    sdkPreparing,
    sdkDeleting,
    sdkChecked,
    settings,
    loaded,
    state,
    pending,
    prepareSdk,
    refreshSdk,
    deleteSdk,
    cancelExport,
  } = useDesktopStore()
  const disabled = !loaded || pending || state.busy || sdkChecking || sdkDeleting
  const check = sdkCheckFailed || sdk?.status === 'incompatible'
  const downloading = sdkPreparing && sdk?.status === 'downloading'
  const percent = sdk?.total ? Math.min(100, ((sdk.received ?? 0) / sdk.total) * 100) : 0
  const empty = !settings.gamePath.trim()
  if (sdk?.status === 'notApplicable' || (!capture && !sdkHasFiles && empty)) return null
  const status = sdkCheckFailed
    ? 'checkFailed'
    : !sdkChecked || (sdkChecking && !capture)
      ? 'checking'
      : sdk?.status
  const label = empty
    ? t('settings.notConfigured')
    : status === 'incompatible' && channel === 'bilibili'
      ? t('desktop.sdk.bilibiliMissing')
      : !status
        ? '—'
        : t(`desktop.sdk.${status}`)
  const showDetails = !sdkCheckFailed && status !== 'checking'

  const buttonClass =
    'rounded px-3 py-1.5 text-sm enabled:hover:bg-(--color-surface-hover) enabled:hover:text-(--color-accent)'
  const prepareButton = !empty && sdk && !sdkPreparing && !check && sdk.status !== 'ready' && (
    <WButton
      className={
        capture
          ? 'shrink-0 rounded-md border border-(--color-border) bg-(--color-surface) px-3 py-1 text-sm text-(--color-accent) enabled:hover:border-(--color-accent)'
          : buttonClass
      }
      disabled={disabled}
      data-testid={capture ? 'sdk-download' : 'sdk-prepare'}
      onClick={() => void prepareSdk()}
    >
      {t(
        sdk.status === 'outdated'
          ? 'desktop.sdk.update'
          : !capture && sdk.status === 'failed'
            ? 'desktop.sdk.retryPreparation'
            : sdk.total
              ? 'desktop.update.download'
              : 'desktop.sdk.download',
      )}
    </WButton>
  )
  return (
    <div className="flex flex-col gap-2" data-testid="sdk-settings">
      <div className="text-sm font-medium">{t('desktop.sdk.label')}</div>
      <div
        className={`relative flex min-h-13 items-center gap-y-2 rounded-lg bg-(--color-surface-soft) px-3 py-2.5 ${capture ? 'gap-x-2' : 'flex-wrap gap-x-4'}`}
      >
        <div className="flex min-w-0 flex-[1_1_180px] items-center gap-1.5 text-[13px]">
          <WTooltip text={sdkCheckFailed ? sdkCheckError : ''}>
            <span className="min-w-0 max-w-full shrink-0 wrap-anywhere" data-testid="sdk-state">
              {label}
            </span>
          </WTooltip>
          {showDetails &&
            (downloading && !!sdk.total ? (
              <span className="min-w-0 text-(--color-muted)" data-testid="sdk-download-summary">
                ·{' '}
                {t('desktop.sdk.transferProgress', {
                  received: ((sdk.received ?? 0) / 1048576).toFixed(1),
                  total: (sdk.total / 1048576).toFixed(1),
                })}
              </span>
            ) : !sdkPreparing && sdk?.status === 'ready' && sdk.installedVersion ? (
              <WTooltip
                text={
                  sdk.availableVersion && sdk.availableVersion !== sdk.installedVersion
                    ? t('desktop.sdk.availableVersion', { version: sdk.availableVersion })
                    : ''
                }
              >
                <div className="min-w-0 text-(--color-muted)">
                  <WEllipsis>
                    {[
                      '· ' + sdk.installedVersion,
                      !capture &&
                        sdk.installedBytes &&
                        t('desktop.sdk.storage', {
                          size: (sdk.installedBytes / 1073741824).toFixed(2),
                        }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </WEllipsis>
                </div>
              </WTooltip>
            ) : (
              !sdkPreparing &&
              !!sdk?.total && (
                <div className="min-w-0 text-(--color-muted)" data-testid="sdk-download-summary">
                  <WEllipsis>
                    {'· ' + t('desktop.sdk.size', { total: (sdk.total / 1048576).toFixed(1) })}
                  </WEllipsis>
                </div>
              )
            ))}
        </div>
        {capture ? (
          prepareButton
        ) : confirmDelete ? (
          <div className="w-full flex flex-col gap-2" data-testid="sdk-delete-confirmation">
            <div className="text-sm text-(--color-muted)">{t('desktop.sdk.deleteConfirm')}</div>
            <div className="flex gap-2">
              <WButton
                className={buttonClass}
                disabled={disabled}
                data-testid="sdk-delete-confirm"
                onClick={() => {
                  void deleteSdk().then(() => setConfirmDelete(false))
                }}
              >
                {t('desktop.sdk.delete')}
              </WButton>
              <WButton className={buttonClass} onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </WButton>
            </div>
          </div>
        ) : (
          <div className="ml-auto flex shrink-0 flex-wrap justify-end gap-2">
            {sdkPreparing ? (
              <WButton
                className={buttonClass}
                disabled={sdk?.status === 'stopping'}
                data-testid="sdk-cancel"
                onClick={() => void cancelExport()}
              >
                {t(downloading ? 'desktop.sdk.cancelDownload' : 'desktop.sdk.stopPreparing')}
              </WButton>
            ) : (
              <>
                {prepareButton}
                {(sdkCheckFailed || sdk?.status === 'ready' || sdk?.status === 'incompatible') && (
                  <WButton
                    className={buttonClass}
                    disabled={disabled}
                    data-testid="sdk-check"
                    onClick={() => void refreshSdk('verify')}
                  >
                    {t(sdkCheckFailed ? 'desktop.sdk.retry' : 'desktop.sdk.checkUpdates')}
                  </WButton>
                )}
                {sdkHasFiles && (
                  <WButton
                    className={buttonClass}
                    disabled={disabled}
                    data-testid="sdk-delete"
                    onClick={() => setConfirmDelete(true)}
                  >
                    {t('desktop.sdk.delete')}
                  </WButton>
                )}
              </>
            )}
          </div>
        )}
        {downloading && !!sdk.total && (
          <div
            className="absolute inset-x-3 bottom-1 h-1 overflow-hidden rounded-full bg-(--color-border)"
            data-testid="sdk-download-progress"
          >
            <div
              className="h-full rounded-full bg-(--color-accent)"
              style={{ width: percent + '%' }}
            />
          </div>
        )}
      </div>
    </div>
  )
}
