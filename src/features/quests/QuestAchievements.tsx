import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { QuestDetails } from './QuestDetails.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { plainText } from '#src/features/achievements/lib/data.ts'
import type { Quest } from '#root/build/quest-catalog.ts'
import { Gem } from './QuestFilters.tsx'
import type { QuestList } from './list.ts'

export function QuestAchievements({
  q,
  list,
  language,
}: {
  q: Quest
  list: QuestList
  language: string
}) {
  const { t } = useTranslation()
  const units = q.achievementUnits.map((id) => list.units.get(id)!)
  const finished = units.every((unit) => unit.finished)
  return (
    <QuestDetails
      testId="quest-achievement-details"
      className="w-[360px]"
      content={units.map(({ id, members, astrite, questIds, finished }) => (
        <div key={id} className="border-b border-(--line) py-3 last:border-0">
          <div className="flex items-center gap-2 text-xs font-medium text-(--color-accent-muted)">
            {members.length > 1 && (
              <span className="rounded bg-(--color-selection) px-1.5 py-0.5">
                {t(members.length === 2 ? 'ui.exclusivePair' : 'ui.exclusiveChoice')}
              </span>
            )}
            {t('quests.link.' + members[0].type)}
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 font-semibold text-(--color-gold)">
              <Gem />
              {astrite}
            </span>
          </div>
          {members.map((a) => {
            const done = list.completedAchievements.has(a.id)
            const text = a.texts[language]
            return (
              <div
                key={a.id}
                data-achievement-id={a.id}
                data-done={done}
                data-excluded={finished && !done}
                className="mt-1.5 data-[excluded=true]:opacity-60"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {plainText(text?.title) || t('ui.missingTitle')}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs text-(--color-muted)">
                    {done && <WSvg name="check" size={13} />}
                    {t(done ? 'ui.finished' : finished ? 'quests.otherChosen' : 'ui.unfinished')}
                  </span>
                </div>
                <div className="mt-0.5 text-xs leading-relaxed text-(--color-muted)">
                  {plainText(text?.description) || t('ui.missingDescription')}
                </div>
              </div>
            )
          })}
          {questIds.length > 1 && (
            <div className="mt-2 rounded-md bg-(--color-surface-soft) px-2 py-1.5 text-xs leading-relaxed">
              <div className="mb-0.5 font-medium">{t('quests.shared')}</div>
              {questIds.map((key) => (
                <div key={key}>{list.byId.get(key)}</div>
              ))}
            </div>
          )}
        </div>
      ))}
    >
      <WButton
        data-testid={'quest-achievements-' + q.id}
        data-done={finished}
        className="inline-flex min-h-8 min-w-12 items-center justify-center gap-1 rounded-md px-1 text-sm font-semibold text-(--color-gold) tabular-nums hover:bg-(--color-surface-hover) data-[done=true]:text-(--color-muted) data-[expanded=true]:bg-(--color-selection)"
      >
        <WSvg name="achievement-tab" size={22} />
        {list.achievementStars.get(q.id)}
      </WButton>
    </QuestDetails>
  )
}
