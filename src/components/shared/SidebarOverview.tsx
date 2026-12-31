import { useTranslation } from 'react-i18next'
import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

export function SidebarOverview({
  summary,
  progressLabel,
  hiddenLabel,
  testId,
}: {
  summary?: {
    finished: number
    total: number
    completedAstrite: number
    astrite: number
    completedHidden: number
    hidden: number
  }
  progressLabel: string
  hiddenLabel?: string
  testId: string
}) {
  const { t: tr } = useTranslation()
  const imageUrl = useImageUrl()
  return (
    <div className="nav-overview shrink-0 rounded-lg bg-(--color-surface) py-2 pr-(--nav-inset) pl-(--category-inset)">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="grid min-w-0 flex-1 grid-cols-[18px_minmax(0,1fr)] items-center gap-(--nav-gap)">
          <span
            className="achievement-progress-ring size-3.5 shrink-0 justify-self-center rounded-full [mask-image:radial-gradient(circle,transparent_4.5px,#000_5px)]"
            style={{
              background: `conic-gradient(var(--color-accent) ${summary?.total ? (summary.finished / summary.total) * 100 : 0}%, var(--color-nav-border) 0)`,
            }}
          />
          <WEllipsis className="flex-1 text-xs leading-relaxed text-(--color-nav-muted)">
            {progressLabel}
          </WEllipsis>
        </div>
        <span className="nav-count shrink-0 text-[10px] whitespace-nowrap text-(--color-nav-muted)">
          {summary ? `${summary.finished}/${summary.total}` : '—/—'}
        </span>
      </div>
      {summary && (
        <div
          className="archive-summary mt-2 grid grid-cols-1 gap-2 text-xs text-(--color-nav-muted)"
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
            ...(hiddenLabel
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
  )
}
