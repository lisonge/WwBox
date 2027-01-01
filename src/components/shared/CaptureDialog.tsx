import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { GamePathInput } from '#src/features/settings/components/GamePathInput.tsx'
import type { Section } from '#src/core/accounts/index.ts'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { useCaptureStore } from '#src/stores/capture/index.ts'

export function CaptureDialog({ section }: { section: Section }) {
  const quest = section === 'quests'
  const { t } = useTranslation()
  const { open, show, capturing, capture } = useCaptureStore(
    useShallow((s) => ({
      open: s.dialog === section,
      show: s.show,
      capturing: s.running !== null,
      capture: s.capture,
    })),
  )
  const { loaded, pending: desktopPending, state, detectPath } = useDesktopStore()
  const feedback = useDelayedLoading(open && (capturing || desktopPending || state.busy))
  useEffect(() => {
    if (open && loaded) void detectPath('auto')
  }, [open, loaded, detectPath])

  return (
    <WDialog
      heading={t(quest ? 'quests.capture.title' : 'capture.title')}
      open={open}
      onOpenChange={(open) => show(open ? section : null)}
      closeBusy={(capturing || desktopPending) && feedback}
      className="w-[520px]"
      data-testid={quest ? 'quest-capture-dialog' : 'capture-dialog'}
    >
      <div className="flex flex-col gap-5 overflow-auto p-5">
        <GamePathInput disabled={!loaded} busy={feedback} />
        <div
          className={`space-y-1 rounded-lg border p-3 text-sm leading-relaxed wrap-anywhere ${
            quest
              ? 'border-(--color-border) bg-(--color-surface-soft)'
              : 'border-(--color-gold)/30 bg-(--color-gold)/5'
          }`}
        >
          <div
            className={`flex items-center gap-2 font-medium ${quest ? 'text-(--color-accent)' : 'text-(--color-gold)'}`}
          >
            <WSvg name="info" size={16} />
            {t(quest ? 'quests.capture.localReadTitle' : 'capture.accountRiskTitle')}
          </div>
          <div>{t(quest ? 'quests.capture.localRead' : 'capture.accountRisk')}</div>
        </div>
        <WButton
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-4 text-sm font-medium text-(--color-on-accent) w-hover:bg-(--color-accent-hover)"
          data-testid={quest ? 'quest-capture-start' : 'capture-start'}
          disabled={!loaded}
          busy={feedback}
          loading={capturing && feedback}
          icon="play"
          onClick={() => void capture(section)}
        >
          {t('desktop.start')}
        </WButton>
      </div>
    </WDialog>
  )
}
