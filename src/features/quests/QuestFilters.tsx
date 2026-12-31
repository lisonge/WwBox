import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WButton } from '#src/components/ui/WButton.tsx'
import { QuestIcon } from './QuestIcon.tsx'
import { WInput } from '#src/components/ui/WInput.tsx'
import { ViewerNavigation } from '#src/features/achievements/components/ViewerLayout.tsx'
import { AchievementVersionFilter } from '#src/features/achievements/components/AchievementVersionFilter.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WCheckBox } from '#src/components/ui/WCheckBox.tsx'
import { SidebarOverview } from '#src/components/shared/SidebarOverview.tsx'
import { useQuestStore } from '#src/stores/quests.ts'
import type { QuestList } from './list.ts'
import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { useImageUrl } from '#src/lib/useImageUrl.ts'

export function Gem() {
  const image = useImageUrl()
  return (
    <img src={image(imageLinks['astrite.png'])} alt="" className="size-5 shrink-0 object-contain" />
  )
}

export function QuestSidebar({
  list,
  open,
  onClose,
}: {
  list: QuestList
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { filters, update } = useQuestStore(
    useShallow(({ view: { filters }, update }) => ({ filters, update })),
  )
  return (
    <ViewerNavigation store={useQuestStore} testId="quest-navigation" open={open} onClose={onClose}>
      <SidebarOverview
        testId="quest-summary"
        progressLabel={t('quests.progress')}
        summary={list.summary}
      />
      <div data-field="kind" className="shrink-0 pt-3">
        {Array.from(list.kindLabels, ([id, label]) => {
          const { total, finished } = list.kindProgress.get(id)!
          const checked = filters.kind === id
          return (
            <WButton
              key={id}
              data-option={id}
              data-selected={checked}
              className="grid w-full grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-(--nav-gap) rounded-md py-[7px] pr-(--nav-inset) pl-(--category-inset) text-start text-[13px] text-(--color-nav-muted) not-last:mb-[2px] enabled:hover:bg-(--color-nav-hover) enabled:hover:text-(--color-accent) data-[selected=true]:bg-(--color-nav-selection) data-[selected=true]:font-semibold data-[selected=true]:text-(--color-accent)"
              onClick={() => {
                update({ kind: checked ? '' : id })
                onClose()
              }}
            >
              <QuestIcon id={Number(id)} />
              <WEllipsis>{label}</WEllipsis>
              {finished === total ? (
                <WTooltip text={t('ui.finished')}>
                  <WSvg name="check" size={14} className="text-(--color-gold)" />
                </WTooltip>
              ) : (
                <span className="shrink-0 text-[11px] tabular-nums">
                  {finished}/{total}
                </span>
              )}
            </WButton>
          )
        })}
      </div>
    </ViewerNavigation>
  )
}

export function QuestToolbar({ list }: { list: QuestList }) {
  const { t } = useTranslation()
  const { filters, update } = useQuestStore(
    useShallow(({ view: { filters }, update }) => ({ filters, update })),
  )
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2.5 pt-3.5 pb-2 narrow:gap-[7px] narrow:pt-3">
      <div className="flex min-w-0 flex-auto items-center gap-2.5 narrow:basis-full narrow:gap-[7px]">
        <div className="flex h-9 w-40 min-w-0 grow items-center gap-2 rounded-sm border border-(--line) bg-(--color-surface) px-3 text-(--color-muted) focus-within:border-(--color-focus)">
          <WSvg name="search" size={16} />
          <WInput
            variant="embedded"
            className="flex-1 text-(--color-text)"
            value={filters.query}
            placeholder={t('quests.search')}
            onChange={(e) => update({ query: e.target.value })}
          />
          {filters.query && (
            <WButton onClick={() => update({ query: '' })}>
              <WSvg name="x" size={15} />
            </WButton>
          )}
        </div>
        <AchievementVersionFilter
          versions={filters.versions}
          versionCounts={list.versionCounts}
          onVersionsChange={(versions) => update({ versions })}
        />
      </div>
      <div className="ml-auto flex max-w-full items-center gap-2.5 narrow:gap-[7px] narrow:[--checkbox-px:4px] narrow:[--checkbox-text:11px]">
        <WCheckBox
          data-testid="quest-status"
          checked={filters.hideCompleted}
          onCheckedChange={(hideCompleted) => update({ hideCompleted })}
        >
          {t('common.unfinishedOnly')}
        </WCheckBox>
        <WTooltip
          text={
            t('quests.direct', { astrite: list.stars }) +
            '\n' +
            t('quests.achievementStars', { current: list.linked.earned, total: list.linked.total })
          }
        >
          <span className="inline-flex">
            <WCheckBox
              data-testid="quests-stars"
              checked={filters.stars}
              onCheckedChange={(stars) => update({ stars })}
            >
              {t('quests.stars')}
            </WCheckBox>
          </span>
        </WTooltip>
      </div>
      {filters.kind && (
        <WButton
          className="flex min-w-0 max-w-36 items-center gap-1 rounded-md bg-(--color-selection) px-2 py-1.5 text-xs text-(--color-accent) sidebar-docked:hidden"
          onClick={() => update({ kind: '' })}
        >
          <WEllipsis>{list.kindLabels.get(filters.kind)!}</WEllipsis>
          <WSvg name="x" size={12} />
        </WButton>
      )}
    </div>
  )
}
