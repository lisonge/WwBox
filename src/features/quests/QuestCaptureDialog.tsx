import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { GamePathInput } from '#src/features/settings/components/GamePathInput.tsx'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { useQuestStore } from '#src/stores/quests.ts'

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

  return (
    <WDialog
      heading={t('quests.capture.title')}
      open={open}
      onOpenChange={setOpen}
      closeDisabled={capturing}
      className="w-[520px]"
      data-testid="quest-capture-dialog"
    >
      <div className="flex flex-col gap-5 overflow-auto p-5">
        <GamePathInput disabled={disabled} />
        <WButton
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-4 text-sm font-medium text-(--color-on-accent) enabled:hover:bg-(--color-accent-hover)"
          data-testid="quest-capture-start"
          disabled={disabled}
          loading={capturing}
          onClick={captureLocal}
        >
          <WSvg
            name={capturing ? 'loader-circle' : 'play'}
            size={16}
            className={capturing ? 'animate-spin' : ''}
          />
          {t('desktop.start')}
        </WButton>
      </div>
    </WDialog>
  )
}
