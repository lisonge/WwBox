import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { GamePathInput } from '#src/features/settings/components/GamePathInput.tsx'
import { formatDate } from '#src/i18n/index.ts'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { useQuestStore } from '#src/stores/quests/viewer.ts'

export default function QuestCaptureDialog() {
  const { t } = useTranslation()
  const { open, setOpen, capturing, captureLocal } = useQuestStore(
    useShallow((s) => ({
      open: s.captureOpen,
      setOpen: s.setCaptureOpen,
      capturing: s.capturing,
      captureLocal: s.captureLocal,
    })),
  )
  const { loaded, pending, state, sdkPreparing, detectPath } = useDesktopStore()
  const disabled = !loaded || pending || state.busy || sdkPreparing || capturing
  useEffect(() => {
    if (open && loaded) void detectPath('auto')
  }, [open, loaded, detectPath])

  const feedback = useDelayedLoading(capturing)
  return (
    <>
      <WDialog
        heading={t('quests.capture.title')}
        open={open}
        onOpenChange={setOpen}
        closeBusy={feedback}
        className="w-[520px]"
        data-testid="quest-capture-dialog"
      >
        <div className="flex flex-col gap-5 overflow-auto p-5">
          <GamePathInput disabled={disabled} />
          <div className="text-sm leading-relaxed text-(--color-muted)">
            {t('quests.capture.hint')}
          </div>
          <WButton
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-4 text-sm font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover)"
            data-testid="quest-capture-start"
            disabled={!loaded || pending || state.busy || sdkPreparing}
            icon="play"
            loading={feedback}
            onClick={() => void captureLocal()}
          >
            {t('desktop.start')}
          </WButton>
        </div>
      </WDialog>
      <OlderCaptureDialog />
    </>
  )
}

function OlderCaptureDialog() {
  const { t } = useTranslation()
  const older = useQuestStore((s) => s.olderCapture)
  const capturing = useQuestStore((s) => s.capturing)
  const cancelOverwrite = useQuestStore((s) => s.cancelOverwrite)
  const captureLocal = useQuestStore((s) => s.captureLocal)

  const feedback = useDelayedLoading(capturing)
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
              className="rounded-md border border-(--color-danger)/50 bg-(--color-danger)/10 px-3 py-2 text-(--color-danger) enabled:hover:bg-(--color-danger)/20"
              data-testid="quest-capture-overwrite"
              loading={feedback}
              onClick={() => void captureLocal(true)}
            >
              {t('quests.capture.replace')}
            </WButton>
            <WButton
              className="rounded-md bg-(--color-accent) px-3 py-2 font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover)"
              data-testid="quest-capture-back"
              disabled={capturing}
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
