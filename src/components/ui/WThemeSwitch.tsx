import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { usePreferencesStore } from '#src/stores/preferences.ts'
import { WButton } from './WButton.tsx'
import { WSvg } from './WSvg.tsx'

export function WThemeSwitch() {
  const { t } = useTranslation()
  const { mode, ready, setMode } = usePreferencesStore()
  const busy = useDelayedLoading(!ready)
  return (
    <div
      className="w-theme-switch flex flex-wrap gap-1 rounded-lg bg-(--color-page) p-1"
      data-testid="theme-options"
    >
      {(['auto', 'light', 'dark'] as const).map((value) => (
        <WButton
          key={value}
          data-testid={`theme-${value}`}
          data-selected={mode === value}
          busy={busy}
          onClick={() => void setMode(value)}
          className="flex min-h-9 items-center gap-2 rounded-md px-3 py-2 text-sm text-(--color-muted) w-hover:bg-(--color-surface-hover) data-[selected=true]:bg-(--color-surface) data-[selected=true]:text-(--color-accent) data-[selected=true]:shadow-sm"
        >
          <WSvg
            name={value === 'auto' ? 'monitor' : value === 'light' ? 'sun' : 'moon'}
            size={16}
          />
          {t(value === 'auto' ? 'common.system' : `common.${value}`)}
        </WButton>
      ))}
    </div>
  )
}
