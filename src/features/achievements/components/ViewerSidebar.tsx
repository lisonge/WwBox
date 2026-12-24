import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { usePreferencesStore } from '#src/stores/preferences.ts'

const astriteIcon = imageLinks['astrite.png']

import { isFinished, summarize, titleOf } from '#src/features/achievements/lib/data.ts'
import {
  achievementCategoryIcons,
  achievementGroupIcons,
} from '#src/features/achievements/lib/achievement-icons.ts'
import type { ViewerCatalog } from './useViewerCatalog.ts'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

const sidebarNavColumns = 'grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-(--nav-gap)'

function NavProgress({
  countClass,
  finished,
  total,
  alwaysShowCount,
}: {
  countClass: string
  finished?: number
  total?: number
  alwaysShowCount?: boolean
}) {
  const { t } = useTranslation()
  const completed = total !== undefined && total > 0 && finished === total

  return (
    <span className="nav-progress inline-flex flex-none items-center">
      {completed && !alwaysShowCount ? (
        <WTooltip text={t('ui.finished')}>
          <WSvg
            className="nav-completion-icon text-(--color-gold)"
            name="check"
            size={14}
            strokeWidth={2.5}
          />
        </WTooltip>
      ) : (
        <span className={`nav-count text-[10px] whitespace-nowrap ${countClass}`}>
          {finished ?? '—'}/{total ?? '—'}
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
  const selectedGroup = useViewerStore((state) => state.filters.group)
  const selectedCategory = useViewerStore((state) => state.filters.category)
  const selectScope = useViewerStore((state) => state.selectScope)
  const language = usePreferencesStore((state) => contentLanguageCodes[state.language])
  function navigate(category: number | null, group: number | null = null) {
    selectScope(category, group)
    onClose()
  }
  const summary = useMemo(() => summarize(mainItems, exclusiveById), [mainItems, exclusiveById])
  const { categoryCounts, groupCounts } = useMemo(() => {
    function countBy(key: 'categoryId' | 'groupId') {
      const counts = new Map<number, { finished: number; total: number }>()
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
    <>
      {open && (
        <WButton
          className="nav-scrim absolute inset-0 z-[29] hidden bg-(--color-scrim) sidebar-overlay:block"
          data-testid="收起导航"
          onClick={() => onClose()}
        />
      )}
      <div
        className="sidebar absolute inset-y-0 left-0 z-30 w-(--sidebar-width) overflow-hidden border-r border-(--color-border) bg-(--color-nav-page) sidebar-overlay:w-[min(var(--sidebar-width),calc(100vw-40px))] sidebar-overlay:[transform:translateX(-100%)] sidebar-overlay:transition-transform sidebar-overlay:duration-200 sidebar-overlay:data-[open=true]:[transform:translateX(0)]"
        data-open={open}
      >
        <WScrollArea
          className="sidebar-scroll relative flex h-full w-full flex-col overflow-y-auto px-[18px] pt-2 pb-[22px] text-(--color-nav-muted) [--category-inset:6px] [--w-focus-offset:-2px] [--color-focus:var(--color-accent)] [--nav-gap:10px] [--nav-inset:12px] compact:px-3.5"
          data-testid="成就分类导航"
        >
          <div className="nav-overview rounded-lg bg-(--color-surface) py-2 pr-(--nav-inset) pl-(--category-inset)">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <div className="grid min-w-0 flex-1 grid-cols-[18px_minmax(0,1fr)] items-center gap-(--nav-gap)">
                <span
                  className="achievement-progress-ring size-3.5 shrink-0 justify-self-center rounded-full [mask-image:radial-gradient(circle,transparent_4.5px,#000_5px)]"
                  style={{
                    background: `conic-gradient(var(--color-accent) ${summary.total ? (summary.finished / summary.total) * 100 : 0}%, var(--color-nav-border) 0)`,
                  }}
                />
                <WEllipsis className="flex-1 text-xs leading-relaxed text-(--color-nav-muted)">
                  {tr('ui.achievementProgress')}
                </WEllipsis>
              </div>
              <span className="nav-count shrink-0 text-[10px] whitespace-nowrap text-(--color-nav-muted)">
                {data ? `${summary.finished}/${summary.total}` : '—/—'}
              </span>
            </div>
            {data && (
              <div
                className="archive-summary mt-2 grid grid-cols-1 gap-2 text-xs text-(--color-nav-muted)"
                data-testid="成就统计"
              >
                {[
                  {
                    label: tr('ui.earnedAstrite'),
                    image: astriteIcon,
                    current: summary.completedAstrite,
                    total: summary.astrite,
                    testId: 'completed-astrite',
                  },
                  {
                    label: tr('ui.hidden'),
                    current: units.filter(
                      (members) => members.some((item) => item.hidden) && members.some(isFinished),
                    ).length,
                    total: summary.hidden,
                    testId: 'completed-hidden',
                  },
                ].map(({ label, image, current, total, testId }) => (
                  <div
                    className="archive-summary-item flex min-w-0 items-center justify-between gap-3"
                    key={testId}
                  >
                    <div className="grid min-w-0 flex-1 grid-cols-[18px_minmax(0,1fr)] items-center gap-(--nav-gap) leading-relaxed">
                      {image ? (
                        <img
                          src={imageUrl(image)}
                          width={14}
                          height={14}
                          className="size-3.5 shrink-0 justify-self-center object-contain"
                          alt=""
                        />
                      ) : (
                        <WSvg
                          name="achievement-hidden"
                          size={14}
                          className="shrink-0 justify-self-center"
                        />
                      )}
                      <WEllipsis className="flex-1">{label}</WEllipsis>
                    </div>
                    <span className="archive-summary-value shrink-0 text-[10px] whitespace-nowrap">
                      <span className="archive-summary-current" data-testid={testId}>
                        {current.toString()}
                      </span>
                      <span className="archive-summary-total">/{total.toString()}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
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
                    className={`category-nav-row ${sidebarNavColumns} w-full rounded-md py-2 pr-(--nav-inset) pl-(--category-inset) text-start text-[12px] text-(--color-nav-section) hover:bg-(--color-nav-hover) hover:text-(--color-accent) data-[active-parent=true]:text-(--color-nav-text) data-[active-parent=true]:font-semibold data-[selected=true]:bg-(--color-nav-selection) data-[selected=true]:text-(--color-accent)`}
                  >
                    {icon ? (
                      <span
                        className="justify-self-center inline-block shrink-0 bg-current [mask-size:contain] [mask-position:center] [mask-repeat:no-repeat]"
                        style={{ width: 17, height: 17, maskImage: `url("${imageUrl(icon)}")` }}
                      />
                    ) : (
                      <span />
                    )}
                    <WEllipsis className="nav-label">
                      {titleOf(category, language, tr('ui.categoryId', { value0: category.id }))}
                    </WEllipsis>
                    <NavProgress finished={finished} total={total} countClass="text-inherit" />
                  </WButton>
                  <div className="sub-navigation mt-0.5 mr-1.5 mb-1 ml-[calc(var(--category-inset)+8px)] border-l-(length:--sub-nav-line-width) border-l-(--color-nav-border) pl-(--sub-nav-inset) [--sub-nav-inset:10px] [--sub-nav-line-width:1px]">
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
                          {icon && (
                            <span
                              className="group-icon inline-block shrink-0 bg-current [mask-size:contain] [mask-position:center] [mask-repeat:no-repeat]"
                              style={{
                                width: 15,
                                height: 15,
                                maskImage: `url("${imageUrl(icon)}")`,
                              }}
                            />
                          )}
                          <WEllipsis className="nav-label flex-1">
                            {titleOf(group, language, tr('ui.group', { value0: group.id }))}
                          </WEllipsis>
                          <NavProgress
                            finished={finished}
                            total={total}
                            countClass="text-inherit opacity-85"
                          />
                        </WButton>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </WScrollArea>
      </div>
    </>
  )
}
