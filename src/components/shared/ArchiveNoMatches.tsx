import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'

export function ArchiveNoMatches({ title, onClear }: { title: string; onClear: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="empty-state flex flex-col items-center justify-center px-5 py-[70px] text-center text-(--color-muted)">
      <div className="ui-h3 mb-2.5 text-[16px] text-(--color-text)">{title}</div>
      <div className="ui-p text-[12px] leading-[1.8]">{t('ui.noMatchesHint')}</div>
      <WButton
        className="button subtle mt-3 inline-flex items-center justify-center gap-2 rounded-[5px] border border-(--color-border) bg-(--color-surface) px-4 py-2.5 text-[11px] font-medium whitespace-nowrap text-(--color-muted) hover:bg-(--color-surface-hover) sidebar-overlay:px-[13px] sidebar-overlay:py-[9px]"
        onClick={onClear}
      >
        {t('ui.clearFilters')}
      </WButton>
    </div>
  )
}
