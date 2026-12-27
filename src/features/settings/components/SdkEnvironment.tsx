import { useTranslation } from 'react-i18next'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { useState } from 'react'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { useDesktopStore } from '#src/stores/desktop.ts'

function useSdkLabel() {
  const { sdk, sdkChecking, sdkCheckFailed } = useDesktopStore()
  const { t } = useTranslation()
  const status = sdkChecking
    ? 'checking'
    : sdkCheckFailed
      ? 'checkFailed'
      : (sdk?.status ?? 'checking')
  const percent = sdk?.total
    ? Math.min(100, Math.floor(((sdk.received ?? 0) / sdk.total) * 100))
    : 0
  return (
    t(`desktop.sdk.${status}`) + (status === 'downloading' && !!sdk?.total ? ` ${percent}%` : '')
  )
}

export function SdkSettings() {
  const { t } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const {
    sdk,
    sdkHasFiles,
    sdkChecking,
    sdkCheckFailed,
    sdkCheckError,
    sdkPreparing,
    sdkDeleting,
    sdkResume,
    state,
    pending,
    prepareSdk,
    refreshSdk,
    deleteSdk,
    cancelExport,
  } = useDesktopStore()
  const label = useSdkLabel()
  const disabled = pending || state.busy || sdkChecking || sdkDeleting
  const buttonClass =
    'rounded px-3 py-1.5 text-sm enabled:hover:bg-(--color-surface-hover) enabled:hover:text-(--color-accent)'
  return (
    <div className="flex flex-col gap-2" data-testid="sdk-settings">
      <div className="flex items-center gap-1.5">
        <span className="text-sm font-medium">{t('desktop.sdk.label')}</span>
        <WTooltip
          text={[
            t('desktop.sdk.usageHint'),
            t(
              sdkResume
                ? 'desktop.sdk.downloadResumeDescription'
                : 'desktop.sdk.downloadDescription',
            ),
          ].join('\n')}
        >
          <WButton
            className="inline-flex text-(--color-muted) enabled:hover:text-(--color-accent)"
            data-testid="sdk-info"
          >
            <WSvg name="info" size={15} />
          </WButton>
        </WTooltip>
      </div>
      <div className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-(--color-surface-soft) px-3 py-2.5">
        <div className="flex min-w-0 flex-[1_1_180px] items-center gap-1.5 text-[13px]">
          <WTooltip text={sdkCheckFailed ? sdkCheckError : ''}>
            <span className="shrink-0" data-testid="sdk-state">
              {label}
            </span>
          </WTooltip>
          {sdkPreparing && sdk?.status === 'downloading' && !!sdk.total ? (
            <span className="min-w-0 text-(--color-muted)" data-testid="sdk-download-summary">
              ·{' '}
              {t('desktop.sdk.transferProgress', {
                received: ((sdk.received ?? 0) / 1048576).toFixed(1),
                total: (sdk.total / 1048576).toFixed(1),
              })}
            </span>
          ) : !sdkPreparing && sdk?.installedVersion ? (
            <WTooltip
              text={
                sdk.status === 'outdated' && sdk.availableVersion
                  ? t('desktop.sdk.availableVersion', { version: sdk.availableVersion })
                  : ''
              }
            >
              <div className="min-w-0 text-(--color-muted)">
                <WEllipsis>{`· ${t('desktop.sdk.resourceVersion', { version: sdk.installedVersion })}`}</WEllipsis>
              </div>
            </WTooltip>
          ) : (
            !sdkPreparing &&
            !!sdk?.total && (
              <span className="text-(--color-muted)" data-testid="sdk-download-summary">
                · {t('desktop.sdk.size', { total: Math.ceil(sdk.total / 1048576) })}
              </span>
            )
          )}
        </div>
        {confirmDelete ? (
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
                {t('desktop.sdk.cancelDownload')}
              </WButton>
            ) : (
              <>
                {sdk?.status !== 'ready' && !sdkCheckFailed && sdk?.status !== 'incompatible' && (
                  <WButton
                    className={buttonClass}
                    disabled={disabled}
                    data-testid="sdk-prepare"
                    onClick={() => void prepareSdk()}
                  >
                    {t(
                      sdk?.status === 'outdated'
                        ? 'desktop.sdk.update'
                        : sdk?.status === 'failed'
                          ? 'desktop.sdk.retryPreparation'
                          : 'desktop.sdk.download',
                    )}
                  </WButton>
                )}
                {(sdkCheckFailed || sdk?.status === 'ready' || sdk?.status === 'incompatible') && (
                  <WButton
                    className={buttonClass}
                    disabled={disabled}
                    data-testid="sdk-check"
                    onClick={() => void refreshSdk(true)}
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
      </div>
    </div>
  )
}
