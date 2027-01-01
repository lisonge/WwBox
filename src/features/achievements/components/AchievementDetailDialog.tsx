import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'

const astriteIcon = imageLinks['astrite.png']

import { getAchievementRoles } from '#src/features/achievements/lib/achievement-roles.ts'
import {
  isFinished,
  plainText,
  titleOf,
  type Achievement,
  type AchievementView,
} from '#src/core/accounts/achievement-view.ts'
import { AchievementSearch } from './AchievementSearch.tsx'
import { useSearchHighlight } from '#src/lib/useSearchHighlight.ts'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WCheckBox } from '#src/components/ui/WCheckBox.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

function AchievementDetail({
  item,
  data,
  language,
  query,
}: {
  item: Achievement
  data: AchievementView
  language: string
  query: string
}) {
  const { t: tr } = useTranslation()
  const imageUrl = useImageUrl()
  const capturing = useCaptureStore((state) => !!state.running)
  const { busy, receiving, pendingImport, setAchievementCompleted } = useViewerStore(
    useShallow(({ busy, receiving, pendingImport, setAchievementCompleted }) => ({
      busy,
      receiving,
      pendingImport,
      setAchievementCompleted,
    })),
  )
  const feedback = useDelayedLoading(busy || receiving || capturing)
  const completed = isFinished(item)
  const showManualProgress =
    data.uid === null && item.currentProgress === null && item.maxProgress === null
  const roleRequirement = getAchievementRoles(item.roleRequirement, language)
  const title = plainText(item.texts[language]?.title)
  const description = plainText(item.texts[language]?.description)
  const titleRef = useSearchHighlight(title, query)
  const descriptionRef = useSearchHighlight(description, query)
  return (
    <WScrollArea className="detail-scroll min-h-0 overflow-auto" data-testid="成就详情内容">
      <div className="detail-body px-[30px] py-7 narrow:p-[18px]">
        <div className="mt-2 flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-1">
            <div className="ui-h2 min-w-0 text-2xl font-semibold [overflow-wrap:anywhere]">
              <span id="detail-title" ref={titleRef}>
                {title || tr('ui.missingTitle')}
              </span>
              {item.hidden && (
                <WTooltip text={tr('ui.hiddenBadge')}>
                  <span className="hidden-badge ms-2 inline-flex size-5 items-center justify-center align-middle text-(--color-muted)">
                    <WSvg name="achievement-hidden" size={18} />
                  </span>
                </WTooltip>
              )}
            </div>
            <AchievementSearch item={item} language={language} />
          </div>
          <span className="inline-flex h-8 shrink-0 items-center gap-1 text-xs font-medium text-(--color-gold)">
            <img
              src={imageUrl(astriteIcon)}
              width={16}
              height={16}
              className="size-4 object-contain"
              alt=""
            />
            {item.astrite}
          </span>
        </div>
        <div
          ref={descriptionRef}
          className="ui-p mt-3 whitespace-pre-line leading-7 text-(--color-muted)"
        >
          {description || tr('ui.missingDescription')}
        </div>
        {roleRequirement && (
          <div className="achievement-detail-roles mt-1 text-sm text-(--color-muted)">
            {tr(roleRequirement.requirementKey, { value0: roleRequirement.value0 })}
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-(--color-border) pt-3 text-xs text-(--color-muted)">
          <span className="font-medium whitespace-nowrap text-(--color-text)">
            {showManualProgress
              ? `${Number(completed)}/1`
              : `${item.currentProgress ?? '—'}/${item.maxProgress ?? '—'}`}
          </span>
          <WCheckBox
            className="ms-auto whitespace-nowrap text-(--color-text)"
            data-testid="编辑成就完成状态"
            checked={completed}
            disabled={!!pendingImport}
            busy={feedback}
            onCheckedChange={(checked) => void setAchievementCompleted(item.id, checked)}
          >
            {tr('ui.finished')}
          </WCheckBox>
        </div>
      </div>
    </WScrollArea>
  )
}

export function AchievementDetailDialog({
  selectedId,
  open,
  onOpenChange,
  language,
  query,
}: {
  selectedId: number | null
  open: boolean
  onOpenChange: (open: boolean) => void
  language: string
  query: string
}) {
  const { t: tr } = useTranslation()
  const data = useViewerStore((state) => state.data)
  const selected = data?.achievements.find((item) => item.id === selectedId)
  const category = data?.categories.find((category) => category.id === selected?.categoryId)
  const group = category?.groups.find((group) => group.id === selected?.groupId)
  const categoryFallback = tr('ui.categoryId', { value0: selected?.categoryId })
  const groupFallback = tr('ui.group', { value0: selected?.groupId })

  return (
    <WDialog
      heading={
        selected && (
          <span className="text-sm font-medium text-(--color-muted)">
            {category ? titleOf(category, language, categoryFallback) : categoryFallback}
            {' / '}
            {group ? titleOf(group, language, groupFallback) : groupFallback}
          </span>
        )
      }
      headerExtra={
        selected && (
          <span className="shrink-0 text-[11px] text-(--color-muted)">
            #{selected.id.toString()}
          </span>
        )
      }
      closeTestId="关闭详情"
      className="detail-dialog w-[760px] overflow-hidden"
      open={open && !!selected}
      onOpenChange={onOpenChange}
    >
      {selected && data && (
        <AchievementDetail item={selected} data={data} language={language} query={query} />
      )}
    </WDialog>
  )
}
