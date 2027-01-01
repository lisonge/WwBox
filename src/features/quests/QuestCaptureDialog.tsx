import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { CaptureDialog as ProgressCaptureDialog } from '#src/components/shared/CaptureDialog.tsx'
import { formatDate } from '#src/i18n/index.ts'
import { useCaptureStore } from '#src/stores/capture/index.ts'

export default function QuestCaptureDialog() {
  return (
    <>
      <ProgressCaptureDialog section="quests" />
      <OlderCaptureDialog />
    </>
  )
}

function OlderCaptureDialog() {
  const { t } = useTranslation()
  const older = useCaptureStore((s) => (s.pending?.section === 'quests' ? s.pending : null))
  const capturing = useCaptureStore((s) => s.running !== null)
  const feedback = useDelayedLoading(!!older && capturing)
  const cancelOverwrite = useCaptureStore((s) => s.cancelOverwrite)
  const capture = useCaptureStore((s) => s.capture)

  return (
    <WDialog
      heading={t('quests.capture.olderTitle')}
      open={!!older}
      onOpenChange={cancelOverwrite}
      closeBusy={feedback}
      className="w-[520px]"
      data-testid="quest-older-dialog"
    >
      {older && (
        <div className="space-y-4 overflow-auto p-5 text-sm leading-relaxed wrap-anywhere">
          <div>{t('quests.capture.older', { uid: older.capture.uid })}</div>
          <div className="grid grid-cols-[1fr_1.6fr_1fr] items-center gap-x-3 gap-y-2 rounded-lg bg-(--color-surface-soft) p-3 tabular-nums">
            <span className="col-start-2 text-xs text-(--color-muted)">
              {t('quests.capture.time')}
            </span>
            <span className="text-right text-xs text-(--color-muted)">
              {t('quests.capture.completed')}
            </span>
            <span>{t('quests.capture.existing')}</span>
            <span>{formatDate(older.existingAt)}</span>
            <span className="text-right font-medium">{older.existingCount}</span>
            <span>{t('quests.capture.incoming')}</span>
            <span>{formatDate(older.capture.capturedAt)}</span>
            <span className="text-right font-medium">{older.incomingCount}</span>
          </div>
          <div>
            <div>{t('quests.capture.retryHint')}</div>
            <div className="text-(--color-danger)">{t('quests.capture.warning')}</div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 dialog-stack:flex-col">
            <WButton
              className="rounded-md border border-(--color-danger)/50 bg-(--color-danger)/10 px-3 py-2 text-(--color-danger) w-hover:bg-(--color-danger)/20"
              data-testid="quest-capture-overwrite"
              loading={feedback}
              onClick={() => void capture('quests', true)}
            >
              {t('quests.capture.replace')}
            </WButton>
            <WButton
              className="rounded-md bg-(--color-accent) px-3 py-2 font-medium text-(--color-on-accent) w-hover:bg-(--color-accent-hover)"
              data-testid="quest-capture-back"
              busy={feedback}
              onClick={cancelOverwrite}
            >
              {t('quests.capture.back')}
            </WButton>
          </div>
        </div>
      )}
    </WDialog>
  )
}
