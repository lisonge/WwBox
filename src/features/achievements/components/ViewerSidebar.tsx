import { SidebarOverview } from '#src/components/shared/SidebarOverview.tsx'
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { usePreferencesStore } from '#src/stores/preferences.ts'

import { isFinished, summarize, titleOf } from '#src/core/accounts/achievement-view.ts'
import {
  achievementCategoryIcons,
  achievementGroupIcons,
} from '#src/features/achievements/lib/achievement-icons.ts'
import type { ViewerCatalog } from './useViewerCatalog.ts'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { ViewerNavigation } from '#src/components/shared/ViewerLayout.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WMaskIcon } from '#src/components/ui/WMaskIcon.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

const sidebarNavColumns = 'grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-(--nav-gap)'

type ProgressCounts = { finished: number; total: number }

function ProgressBadge({ finished, total }: ProgressCounts) {
  return (
    <span
      data-completed={total > 0 && finished === total}
      className="nav-percentage shrink-0 rounded-sm bg-(--color-accent)/9 px-[5px] py-px text-[11px] leading-4 font-medium whitespace-nowrap text-(--color-accent) tabular-nums data-[completed=true]:bg-(--color-gold)/11 data-[completed=true]:text-(--color-gold)"
    >
      {total ? `${Math.floor((finished * 100) / total)}%` : '—'}
    </span>
  )
}

function NavProgress({ finished, total }: ProgressCounts) {
  const { t } = useTranslation()
  return (
    <span className="nav-progress inline-flex flex-none items-center">
      {total > 0 && finished === total ? (
        <WTooltip text={t('ui.finished')}>
          <WSvg
            className="nav-completion-icon text-(--color-gold)"
            name="check"
            size={14}
            strokeWidth={2.5}
          />
        </WTooltip>
      ) : (
        <span className="nav-count text-[10px] whitespace-nowrap opacity-85">
          {finished}/{total}
        </span>
      )}
    </span>
  )
}

export function ViewerSidebar({
  catalog,
  open,
  onClose,
}: {
  catalog: ViewerCatalog
  open: boolean
  onClose: () => void
}) {
  const { data, mainItems, exclusiveById, units } = catalog
  const imageUrl = useImageUrl()
  const { t: tr } = useTranslation()
  const selectedGroup = useViewerStore((state) => state.view.filters.group)
  const selectedCategory = useViewerStore((state) => state.view.filters.category)
  const selectScope = useViewerStore((state) => state.selectScope)
  const language = usePreferencesStore((state) => contentLanguageCodes[state.language])
  function navigate(category: number | null, group: number | null = null) {
    selectScope(category, group)
    onClose()
  }
  const summary = useMemo(() => summarize(mainItems, exclusiveById), [mainItems, exclusiveById])
  const { categoryCounts, groupCounts } = useMemo(() => {
    function countBy(key: 'categoryId' | 'groupId') {
      const counts = new Map<number, ProgressCounts>()
      for (const members of units) {
        const finished = Number(members.some(isFinished))
        for (const id of new Set(members.map((item) => item[key]))) {
          const count = counts.get(id) ?? { finished: 0, total: 0 }
          count.total++
          count.finished += finished
          counts.set(id, count)
        }
      }
      return counts
    }
    return { categoryCounts: countBy('categoryId'), groupCounts: countBy('groupId') }
  }, [units])

  return (
    <ViewerNavigation
      store={useViewerStore}
      ready={!!data}
      open={open}
      onClose={onClose}
      testId="成就分类导航"
    >
      <SidebarOverview
        testId="成就统计"
        hiddenLabel={tr('ui.hidden')}
        summary={
          data
            ? {
                ...summary,
                completedHidden: units.filter(
                  (members) => members.some((item) => item.hidden) && members.some(isFinished),
                ).length,
              }
            : undefined
        }
      />
      <div className="category-navigation mt-2">
        {data?.categories.map((category) => {
          const icon = achievementCategoryIcons[category.id]
          const { finished = 0, total = 0 } = categoryCounts.get(category.id) ?? {}
          return (
            <div key={category.id}>
              <WButton
                data-category-id={category.id}
                data-selected={selectedCategory === category.id && selectedGroup === null}
                data-active-parent={selectedCategory === category.id && selectedGroup !== null}
                onClick={() => navigate(category.id)}
                className={`category-nav-row ${sidebarNavColumns} relative w-full rounded-md py-2 pr-(--nav-inset) pl-(--category-inset) text-start text-[12px] text-(--color-nav-section) hover:bg-(--color-nav-hover) hover:text-(--color-accent) data-[active-parent=true]:text-(--color-nav-text) data-[selected=true]:bg-(--color-nav-selection) data-[selected=true]:text-(--color-accent)`}
              >
                {icon ? (
                  <WMaskIcon src={imageUrl(icon)} size={17} className="justify-self-center" />
                ) : (
                  <span />
                )}
                <span className="flex min-w-0 items-center gap-2">
                  <WEllipsis
                    className={`nav-label ${selectedCategory === category.id ? 'font-semibold' : ''}`}
                  >
                    {titleOf(category, language, tr('ui.categoryId', { value0: category.id }))}
                  </WEllipsis>
                  <ProgressBadge finished={finished} total={total} />
                </span>
                <NavProgress finished={finished} total={total} />
              </WButton>
              <div className="sub-navigation mt-0.5 mr-1.5 mb-1 ml-[calc(var(--category-inset)+8px)] flex flex-col gap-0.5 border-l-(length:--sub-nav-line-width) border-l-(--color-nav-border) pl-(--sub-nav-inset) [--sub-nav-inset:10px] [--sub-nav-line-width:1px]">
                {category.groups.map((group) => {
                  const icon = achievementGroupIcons[group.id]
                  const { finished = 0, total = 0 } = groupCounts.get(group.id) ?? {}
                  return (
                    <WButton
                      key={group.id}
                      data-group-id={group.id}
                      data-selected={selectedGroup === group.id}
                      onClick={() => navigate(category.id, group.id)}
                      className="relative flex w-full items-center gap-(--nav-gap) rounded-sm px-2 py-1.5 text-left text-[11px] leading-[1.7] text-(--color-nav-muted) hover:bg-(--color-nav-hover) hover:text-(--color-accent) data-[selected=true]:bg-(--color-nav-selection) data-[selected=true]:text-(--color-accent)"
                    >
                      {icon && <WMaskIcon src={imageUrl(icon)} size={15} className="group-icon" />}
                      <WEllipsis className="nav-label flex-1">
                        {titleOf(group, language, tr('ui.group', { value0: group.id }))}
                      </WEllipsis>
                      <NavProgress finished={finished} total={total} />
                    </WButton>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </ViewerNavigation>
  )
}
