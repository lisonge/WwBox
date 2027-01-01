import type { BusyState } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WInput } from '#src/components/ui/WInput.tsx'
import { WIconButton } from '#src/components/ui/WIconButton.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { captureAvailable } from '#src/lib/environment.ts'
import { useDesktopStore } from '#src/stores/desktop.ts'

export function GamePathInput({ disabled, busy }: { disabled: boolean; busy: BusyState }) {
  const { t } = useTranslation()
  const {
    gamePath,
    savedGamePath,
    channel,
    setGamePath,
    saveGameSettings,
    detectPath,
    choosePath,
  } = useDesktopStore()
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <span>{t('desktop.game')}</span>
        {gamePath && gamePath === savedGamePath && (
          <span
            data-testid="game-channel"
            className="rounded-md bg-(--color-surface-soft) px-2 py-0.5 text-xs text-(--color-muted)"
          >
            {t(`desktop.channel.${channel}`)}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <WInput
          id="game-path"
          data-testid={t('desktop.game')}
          className="min-w-0 flex-1"
          placeholder={t('desktop.gamePlaceholder')}
          value={gamePath}
          busy={busy}
          disabled={disabled}
          onChange={(event) => setGamePath(event.target.value)}
          onBlur={() => void saveGameSettings()}
        />

        <WTooltip text={t('desktop.detect')}>
          <WIconButton
            data-testid={t('desktop.detect')}
            busy={busy}
            disabled={disabled || !captureAvailable}
            onClick={() => void detectPath()}
          >
            <WSvg name="search" size={16} />
          </WIconButton>
        </WTooltip>
        <WTooltip text={t('desktop.choose')}>
          <WIconButton
            data-testid={t('desktop.choose')}
            busy={busy}
            disabled={disabled || !captureAvailable}
            onClick={() => void choosePath()}
          >
            <WSvg name="folder-open" size={16} />
          </WIconButton>
        </WTooltip>
      </div>
    </div>
  )
}
