import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { CaptureDialog as ProgressCaptureDialog } from '#src/components/shared/CaptureDialog.tsx'
import { formatDate } from '#src/i18n/index.ts'
import { useCaptureStore } from '#src/stores/capture/index.ts'

export function CaptureDialog() {
  return (
    <>
      <ProgressCaptureDialog section="achievements" />
      <OverwriteDialog />
    </>
  )
}

function OverwriteDialog() {
  const { t } = useTranslation()
  const pending = useCaptureStore((s) => (s.pending?.section === 'achievements' ? s.pending : null))
  const capturing = useCaptureStore((s) => s.running !== null)
  const feedback = useDelayedLoading(!!pending && capturing)
  const cancelOverwrite = useCaptureStore((s) => s.cancelOverwrite)
  const capture = useCaptureStore((s) => s.capture)

  return (
    <WDialog
      heading={t('capture.olderTitle')}
      open={!!pending}
      onOpenChange={cancelOverwrite}
      closeBusy={feedback}
      className="w-[520px]"
      data-testid="capture-overwrite-dialog"
    >
      {pending && (
        <div className="space-y-4 overflow-auto p-5 text-sm leading-relaxed wrap-anywhere">
          <div>{t('capture.older', { uid: pending.data.uid })}</div>
          <div className="grid grid-cols-[1fr_1.6fr] items-center gap-x-3 gap-y-2 rounded-lg bg-(--color-surface-soft) p-3 tabular-nums">
            <span className="col-start-2 text-xs text-(--color-muted)">{t('capture.time')}</span>
            <span>{t('capture.existing')}</span>
            <span>{formatDate(pending.existingTime)}</span>
            <span>{t('capture.incoming')}</span>
            <span>{formatDate(pending.data.capturedAt)}</span>
          </div>
          <div>
            <div>{t('capture.retryHint')}</div>
            <div className="text-(--color-danger)">{t('capture.warning')}</div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 dialog-stack:flex-col">
            <WButton
              className="rounded-md border border-(--color-danger)/50 bg-(--color-danger)/10 px-3 py-2 text-(--color-danger) w-hover:bg-(--color-danger)/20"
              data-testid="capture-overwrite"
              loading={feedback}
              onClick={() => void capture('achievements', true)}
            >
              {t('capture.replace')}
            </WButton>
            <WButton
              className="rounded-md bg-(--color-accent) px-3 py-2 font-medium text-(--color-on-accent) w-hover:bg-(--color-accent-hover)"
              data-testid="capture-back"
              busy={feedback}
              onClick={cancelOverwrite}
            >
              {t('capture.back')}
            </WButton>
          </div>
        </div>
      )}
    </WDialog>
  )
}
