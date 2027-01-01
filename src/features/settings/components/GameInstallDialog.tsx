import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WButton, outlinedButtonClass } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { gamePathKey, useDesktopStore } from '#src/stores/desktop.ts'

export function GameInstallDialog() {
  const { t } = useTranslation()
  const {
    installs,
    selectedInstall,
    selectInstall,
    savedGamePath,
    confirmInstall,
    cancelInstall,
    pending,
    state,
  } = useDesktopStore()
  const feedback = useDelayedLoading(installs.length > 0 && (pending || state.busy))
  return (
    <WDialog
      data-testid="game-install-dialog"
      heading={t('desktop.install.title')}
      open={installs.length > 0}
      onOpenChange={cancelInstall}
      closeBusy={pending && feedback}
      className="w-[520px]"
    >
      <WScrollArea className="min-h-0 overflow-auto">
        <div className="flex flex-col gap-2 px-5 pt-5 pb-1">
          {installs.map((install) => {
            const selected = selectedInstall === install
            const current = gamePathKey(savedGamePath) === gamePathKey(install.path)
            return (
              <WButton
                key={install.path}
                data-testid={`game-install-${install.channel}`}
                data-selected={selected || undefined}
                data-current={current || undefined}
                busy={pending && feedback}
                onClick={() => selectInstall(install)}
                className="flex items-center gap-3 rounded-lg border border-(--color-border) px-3 py-3 text-left hover:bg-(--color-surface-hover) data-selected:border-(--color-accent) data-selected:bg-(--color-accent)/8"
              >
                <span
                  data-selected={selected || undefined}
                  className="size-4 shrink-0 rounded-full border border-(--color-muted) data-selected:border-[5px] data-selected:border-(--color-accent)"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    {t(`desktop.channel.${install.channel}`)}
                    {current && (
                      <span className="text-xs text-(--color-muted)">
                        {t('desktop.install.current')}
                      </span>
                    )}
                  </span>
                  <span
                    data-testid="game-install-path"
                    className="mt-1 block text-xs whitespace-pre-wrap text-(--color-muted) wrap-anywhere"
                  >
                    {install.path}
                  </span>
                </span>
              </WButton>
            )
          })}
        </div>
      </WScrollArea>
      <div className="flex shrink-0 justify-end gap-2 p-5">
        <WButton className={outlinedButtonClass} busy={pending && feedback} onClick={cancelInstall}>
          {t('common.cancel')}
        </WButton>
        <WButton
          data-testid="game-install-confirm"
          className="rounded-lg bg-(--color-accent) px-4 py-2 text-sm font-medium text-(--color-on-accent) w-hover:bg-(--color-accent-hover)"
          disabled={!selectedInstall}
          busy={state.busy && feedback}
          loading={pending && feedback}
          onClick={() => void confirmInstall()}
        >
          {t('common.confirm')}
        </WButton>
      </div>
    </WDialog>
  )
}
