import { useTranslation } from 'react-i18next'
import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

type SidebarOverviewProps = {
  summary?: {
    finished: number
    total: number
    completedAstrite: number
    astrite: number
    completedHidden: number
    hidden: number
  }
  testId: string
  hiddenLabel?: string
}

function OverallProgress({ finished, total }: { finished: number; total: number }) {
  const { t } = useTranslation()
  const progress = total ? (finished * 100) / total : 0
  return (
    <div className="@container flex items-center justify-between gap-2 pr-(--nav-inset) pl-(--category-inset)">
      <div className="min-w-0">
        <WEllipsis className="text-xs font-medium text-(--color-nav-muted)">
          {t('ui.overallProgress')}
        </WEllipsis>
        <div className="nav-count mt-1 flex items-baseline gap-1 text-[13px] leading-tight whitespace-nowrap text-(--color-nav-muted) tabular-nums">
          <span className="text-[clamp(21px,12cqi,26px)] font-semibold tracking-tight text-(--color-nav-text)">
            {total ? finished : '—'}
          </span>
          <span>/{total || '—'}</span>
        </div>
      </div>
      <div
        className="achievement-progress-ring grid size-[68px] shrink-0 place-items-center rounded-full text-(--color-accent) data-[completed=true]:text-(--color-gold)"
        data-completed={total > 0 && finished === total}
        style={{
          background: `conic-gradient(currentColor ${progress}%, var(--color-nav-border) 0)`,
        }}
      >
        <span className="nav-percentage flex size-[57px] items-center justify-center rounded-full bg-(--color-surface) text-[20px] leading-none font-semibold tracking-tight tabular-nums">
          {total ? (
            <span>
              {Math.floor(progress)}
              <span className="ml-px text-xs">%</span>
            </span>
          ) : (
            '—'
          )}
        </span>
      </div>
    </div>
  )
}

export function SidebarOverview({ summary, hiddenLabel, testId }: SidebarOverviewProps) {
  const { t: tr } = useTranslation()
  const imageUrl = useImageUrl()
  const twoColumns = hiddenLabel !== undefined
  return (
    <div className="nav-overview shrink-0 border-b border-(--color-nav-border) bg-(--color-surface) pt-2.5 pb-3.5">
      <OverallProgress finished={summary?.finished ?? 0} total={summary?.total ?? 0} />
      {summary && (
        <div
          className={`archive-summary mt-3.5 grid text-[11px] text-(--color-nav-muted) ${twoColumns ? 'grid-cols-2 divide-x divide-(--color-nav-border)' : 'grid-cols-1 gap-2 px-(--category-inset)'}`}
          data-testid={testId}
        >
          {[
            {
              label: tr('ui.earnedAstrite'),
              image: imageLinks['astrite.png'],
              current: summary.completedAstrite,
              total: summary.astrite,
              testId: 'completed-astrite',
            },
            ...(twoColumns
              ? [
                  {
                    label: hiddenLabel,
                    current: summary.completedHidden,
                    total: summary.hidden,
                    testId: 'completed-hidden',
                  },
                ]
              : []),
          ].map(({ label, image, current, total, testId }) => (
            <div
              className={`archive-summary-item flex min-w-0 items-center ${twoColumns ? 'flex-col gap-1 px-1.5' : 'justify-between gap-2'}`}
              key={testId}
            >
              <div className="grid max-w-full min-w-0 flex-1 grid-cols-[14px_minmax(0,1fr)] items-center gap-1.5 leading-relaxed">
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
              <span
                className={`archive-summary-value shrink-0 leading-tight whitespace-nowrap tabular-nums ${twoColumns ? 'text-[13px] font-semibold text-(--color-nav-text)' : 'flex items-baseline gap-1'}`}
              >
                <span
                  className={`archive-summary-current ${twoColumns ? '' : 'text-sm font-semibold text-(--color-nav-text)'}`}
                  data-testid={testId}
                >
                  {current.toString()}
                </span>
                <span className="archive-summary-total">/{total.toString()}</span>
              </span>
            </div>
          ))}
          {!twoColumns && (
            <div className="h-1 overflow-hidden rounded-full bg-(--color-nav-border)">
              <div
                className="astrite-progress h-full rounded-full bg-(--color-astrite-progress)"
                style={{
                  width: `${summary.astrite ? (summary.completedAstrite * 100) / summary.astrite : 0}%`,
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
