import { useTranslation } from 'react-i18next'
import { plainText, type Achievement } from '#src/features/achievements/lib/data.ts'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { guideSearch } from '#src/lib/guide-search.ts'

export function AchievementSearch({
  item,
  language,
  compact = false,
}: {
  item: Achievement
  language: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const search = guideSearch(
    language,
    plainText(item.texts[language]?.title).trim(),
    plainText(item.texts['zh-Hans']?.title).trim() ||
      plainText(item.texts['zh-Hant']?.title).trim(),
  )
  if (!search) return null

  return (
    <WTooltip text={t('ui.searchAchievementOn', { site: search.site })}>
      <a
        className={`icon-button pointer-events-auto relative isolate inline-grid shrink-0 place-items-center rounded-[5px] text-(--color-muted) before:absolute before:-z-10 before:rounded-[5px] before:content-[''] hover:text-(--color-text) hover:before:bg-(--color-surface-soft) focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-offset-1 focus-visible:before:outline-(--color-focus) forced-colors:focus-visible:before:outline-[Highlight] w-transition-colors before:w-transition-colors ${compact ? 'ms-1.5 size-6 before:-inset-2' : 'size-8 before:inset-0'}`}
        href={search.href}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          if (event.detail > 0) event.currentTarget.blur()
        }}
        data-testid={compact ? `search-achievement-online-${item.id}` : 'search-achievement-online'}
      >
        <WSvg
          name="search"
          size={compact ? 16 : 18}
          className={compact ? 'group-data-[muted=true]/card:opacity-35' : undefined}
        />
      </a>
    </WTooltip>
  )
}
