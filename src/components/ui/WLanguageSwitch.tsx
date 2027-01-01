import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { usePreferencesStore } from '#src/stores/preferences.ts'
import { WSelect } from './WSelect.tsx'
import { WOption } from './WOption.tsx'
import { languageOptions, browserLanguage, type LanguagePreference } from '#src/i18n/index.ts'

export function WLanguageSwitch() {
  const { t } = useTranslation()
  const language = usePreferencesStore((state) => state.languagePreference)
  const ready = usePreferencesStore((state) => state.ready)
  const setLanguage = usePreferencesStore((state) => state.setLanguage)
  const busy = useDelayedLoading(!ready)
  return (
    <WSelect
      className="w-language-switch w-60 max-sm:w-full shrink-0"
      data-testid={t('common.language')}
      value={language}
      busy={busy}
      onValueChange={(value) => setLanguage(value as LanguagePreference)}
      placement="bottom-end"
      matchPopoverWidth
    >
      <WOption value="auto">
        {t('common.languageAuto', {
          language: languageOptions.find((option) => option.value === browserLanguage())?.label,
        })}
      </WOption>
      {languageOptions.map(({ value, label }) => (
        <WOption key={value} value={value}>
          {label}
        </WOption>
      ))}
    </WSelect>
  )
}
