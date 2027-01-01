import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { useDiagnosticsStore } from '#src/stores/diagnostics.ts'
import { settingsButtonClass } from './SettingsSection.tsx'

export function LogsExportRow() {
  const { t } = useTranslation()
  const open = useDiagnosticsStore((state) => state.open)
  return (
    <div className="flex items-center justify-between gap-5 p-4 max-sm:flex-col max-sm:items-stretch max-sm:gap-3">
      <span className="text-sm text-(--color-muted)">{t('settings.diagnosticsDescription')}</span>
      <WButton
        className={`${settingsButtonClass} shrink-0`}
        icon="arrow-down-to-line"
        onClick={() => open()}
        data-testid="logs-export-open"
      >
        {t('settings.diagnosticsExport')}
      </WButton>
    </div>
  )
}
