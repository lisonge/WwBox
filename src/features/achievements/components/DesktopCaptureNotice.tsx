import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useDesktopStore } from '#src/stores/desktop.ts'

import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'

export function DesktopCaptureNotice() {
  const { t } = useTranslation()
  const { state, pending, notice, dismissNotice, exportLogs } = useDesktopStore(
    useShallow(({ state, pending, notice, dismissNotice, exportLogs }) => ({
      state,
      pending,
      notice,
      dismissNotice,
      exportLogs,
    })),
  )
  const diagnostic = state.collectionDiagnostic
  const noticeCopy = `desktop.captureNotice.${notice ?? 'failed'}`
  const diagnosticCopy = 'desktop.captureDiagnostics'
  const failureReason =
    diagnostic?.code === 'windowTimeout' || diagnostic?.code === 'loginTimeout'
      ? `desktop.${diagnostic.code}`
      : `${diagnosticCopy}.reason.${diagnostic?.code ?? 'unexpected'}`

  return (
    <WDialog
      heading={t(`${noticeCopy}.title`)}
      className="w-[440px] text-[14px]"
      open={!!notice}
      onOpenChange={(open) => {
        if (!open) dismissNotice()
      }}
      data-testid="collection-notice"
    >
      <div className="min-h-0 overflow-auto p-5">
        <div className="leading-[1.6] wrap-anywhere">
          {notice === 'failed' && diagnostic
            ? t([failureReason, `${diagnosticCopy}.reason.unexpected`], {
                field: diagnostic.field,
                attempts: diagnostic.attempts,
              })
            : t(`${noticeCopy}.body`)}
        </div>
        {diagnostic && (
          <div className="mt-3 grid gap-1 text-[13px] wrap-anywhere select-text">
            <div>
              {t(`${diagnosticCopy}.stage`, {
                stage: t(`${diagnosticCopy}.phase.${diagnostic.phase}`),
              })}
            </div>
            <div>{t(`${diagnosticCopy}.code`, { code: diagnostic.code })}</div>
            {diagnostic.nativeErrorCode !== null && (
              <div>{t(`${diagnosticCopy}.nativeCode`, { code: diagnostic.nativeErrorCode })}</div>
            )}
            {diagnostic.detail && (
              <div
                className="mt-2 rounded-md bg-(--color-surface-soft) px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                data-testid="collection-diagnostics-detail"
              >
                {diagnostic.detail}
              </div>
            )}
          </div>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <WButton
            className="rounded-md px-3 py-[7px] enabled:hover:bg-(--color-surface-hover)"
            disabled={pending || state.busy}
            onClick={() => void exportLogs()}
          >
            {t('desktop.exportLogs')}
          </WButton>
          <WButton
            autoFocus
            data-testid="capture-notice-acknowledge"
            className="rounded-md bg-(--color-accent) px-3 py-[7px] text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover)"
            onClick={dismissNotice}
          >
            {t('desktop.acknowledge')}
          </WButton>
        </div>
      </div>
    </WDialog>
  )
}
