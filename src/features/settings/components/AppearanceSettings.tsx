import { captureAvailable } from '#src/lib/environment.ts'
import { WThemeSwitch } from '#src/components/ui/WThemeSwitch.tsx'
import { useTranslation } from 'react-i18next'
import { WLanguageSwitch } from '#src/components/ui/WLanguageSwitch.tsx'
import { DesktopZoom } from './DesktopZoom.tsx'
import { SettingsSection, SettingsRow } from './SettingsSection.tsx'

export function AppearanceSettings() {
  const { t } = useTranslation()
  return (
    <SettingsSection title={t('settings.appearance')}>
      <SettingsRow label={t('common.theme')}>
        <WThemeSwitch />
      </SettingsRow>
      <SettingsRow label={t('common.language')}>
        <WLanguageSwitch />
      </SettingsRow>
      {captureAvailable && (
        <SettingsRow label={t('desktop.zoom.label')}>
          <DesktopZoom />
        </SettingsRow>
      )}
    </SettingsSection>
  )
}
