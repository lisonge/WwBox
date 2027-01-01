import { useDelayedLoading, type BusyState } from '#src/components/ui/useDelayedLoading.ts'
import { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ArchiveNoMatches } from '#src/components/shared/ArchiveNoMatches.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WCheckBox } from '#src/components/ui/WCheckBox.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { useArchiveVirtualizer } from '#src/lib/useArchiveVirtualizer.ts'
import { useQuestStore } from '#src/stores/quests/viewer.ts'
import { guideSearch } from '#src/lib/guide-search.ts'
import { plainText } from '#src/core/accounts/achievement-view.ts'
import { Gem } from './QuestFilters.tsx'
import { QuestIcon } from './QuestIcon.tsx'
import { QuestAchievements } from './QuestAchievements.tsx'
import { QuestDetails } from './QuestDetails.tsx'
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { useSearchHighlight } from '#src/lib/useSearchHighlight.ts'
import type { Quest, QuestCatalog } from '#root/build/quest-catalog.ts'
import { courierKeywords, featuredQuestRewards, type QuestList } from './list.ts'
import type { QuestChain } from './chains.ts'

type Props = { list: QuestList; catalog: QuestCatalog; language: string }
function Reward({ q, catalog, language }: { q: Quest; catalog: QuestCatalog; language: string }) {
  const { t } = useTranslation()
  const imageUrl = useImageUrl()
  const featured = featuredQuestRewards(q.rewards)
  return (
    <WPopover
      trigger={['hover', 'focus', 'click']}
      placement="bottom-end"
      content={
        <WScrollArea className="max-h-[min(320px,var(--w-popover-height))] max-w-[min(65vw,320px)] overflow-auto px-4 py-3 text-sm">
          {q.rewards.map(({ id, quantity }) => {
            const item = catalog.items[id]
            return (
              <div key={id} data-item-id={id} className="flex items-center gap-1.5 py-0.5">
                <img
                  src={imageUrl(item.iconUrl, 'icons')}
                  alt=""
                  className="size-6 shrink-0 object-contain"
                />
                <span className="min-w-0 wrap-anywhere">
                  {plainText(item.names[language]) || t('quests.item', { id })} ×{quantity}
                </span>
              </div>
            )
          })}
        </WScrollArea>
      }
    >
      <WButton
        className="inline-flex min-h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1 text-sm text-(--color-muted) tabular-nums hover:bg-(--color-surface-hover) data-[expanded=true]:bg-(--color-selection)"
        data-testid={'quest-reward-' + q.id}
      >
        {featured.length ? (
          <span className="inline-flex max-w-36 flex-wrap justify-end gap-x-2 gap-y-1 font-semibold text-(--color-gold) max-sm:max-w-24">
            {featured.map(({ id, quantity }) => (
              <span key={id} className="inline-flex items-center gap-1">
                {id === 3 ? (
                  <Gem />
                ) : (
                  <img
                    src={imageUrl(catalog.items[id].iconUrl, 'icons')}
                    alt=""
                    className="size-5 object-contain"
                  />
                )}
                {quantity}
              </span>
            ))}
          </span>
        ) : (
          <WSvg name="gift" size={16} />
        )}
        {featured.length > 0 && <WSvg name="chevron-down" size={13} />}
      </WButton>
    </WPopover>
  )
}

function Version({ value }: { value: string }) {
  return (
    <span className="ms-1 align-super text-[0.72em] leading-none font-semibold whitespace-nowrap text-(--color-search-match)">
      {value}
    </span>
  )
}

const rowIndent = ['', 'ms-5 max-sm:ms-3', 'ms-10 max-sm:ms-6']

function QuestText({ text, query }: { text: string; query: string | readonly string[] }) {
  const ref = useSearchHighlight(text, query)
  return <span ref={ref}>{text}</span>
}

function QuestName({
  q,
  list,
  wide,
  language,
  inSeries,
}: {
  q: Quest
  list: QuestList
  wide: boolean
  language: string
  inSeries?: boolean
}) {
  const { t } = useTranslation()
  const courier = q.courier?.[language]
  const name = courier ? (
    <>
      {!inSeries && (
        <>
          <QuestText text={t('quests.couriers')} query={list.courierTerms} /> ·{' '}
        </>
      )}
      <QuestText text={courier.npc} query={list.courierTerms} />
      <span className="text-sm font-normal text-(--color-muted) max-sm:text-[13px]">
        {' · '}
        <QuestText
          text={courier.action ? t('quests.courierArea', courier) : courier.area}
          query={list.courierTerms}
        />
      </span>
    </>
  ) : (
    <QuestText text={list.byId.get(q.id)!} query={q.names[language] ? list.query : ''} />
  )
  if (list.done.has(q.id)) return name
  const drawn = list.lines.get(q.id)?.drawn
  const pending = (id: number) => !list.done.has(id) && !drawn?.includes(id)
  const needs = q.pre.filter(pending)
  const remaining = q.stepPre?.filter(pending) ?? []
  if (!needs.length && !remaining.length && !q.alternative) return name
  const reference = (id: number) => {
    const kind = list.kindById.get(id)!
    return (
      <div key={id}>
        {kind !== String(q.kind) && (
          <span className="text-(--color-muted)">{list.kindLabels.get(kind)} · </span>
        )}
        {list.byId.get(id)}
      </div>
    )
  }
  return (
    <QuestDetails
      testId="quest-condition-details"
      placement={wide ? 'right' : 'bottom-start'}
      content={
        <div className="flex flex-col gap-1.5 py-3">
          {needs.length > 0 && (
            <div className="text-xs font-medium text-(--color-accent-muted)">
              {t('quests.prerequisites')}
            </div>
          )}
          {needs.map(reference)}
          {remaining.length > 0 && (
            <div className="text-xs font-medium text-(--color-accent-muted)">
              {q.series === 'bounty'
                ? t('quests.commissions', { count: remaining.length })
                : t('quests.related')}
            </div>
          )}
          {remaining.map(reference)}
          {q.alternative && <div>{t('quests.choice')}</div>}
        </div>
      }
    >
      <WButton
        data-testid={'quest-conditions-' + q.id}
        className="inline max-w-full text-start align-baseline wrap-anywhere hover:text-(--color-accent) data-[expanded=true]:text-(--color-accent)"
      >
        {name}
      </WButton>
    </QuestDetails>
  )
}

function VerticalLine({ up, down }: { up: boolean; down: boolean }) {
  if (!up && !down) return null
  return (
    <span
      className={
        'pointer-events-none absolute start-1/2 w-px bg-(--color-border-strong) ' +
        (up ? '-top-2 ' : 'top-1/2 ') +
        (down ? '-bottom-[9px]' : 'bottom-1/2')
      }
    />
  )
}

function QuestRow({
  q,
  depth,
  inSeries,
  busy,
  list,
  catalog,
  language,
  wide,
}: Props & { busy: BusyState; wide: boolean; q: Quest; depth: number; inSeries?: boolean }) {
  const { t } = useTranslation()
  const toggle = useQuestStore((s) => s.toggle)
  const done = list.done.has(q.id)
  const name = list.byId.get(q.id)!
  const chinese = q.names['zh-Hans'] ?? undefined
  const search = q.courier
    ? guideSearch(language, courierKeywords(name), chinese && courierKeywords(chinese))
    : guideSearch(language, name, chinese)
  const chain = list.chains.get(q.id)
  const line = list.lines.get(q.id)
  const contentClass =
    'transition-[opacity,filter] duration-150 motion-reduce:transition-none' +
    (done ? ' opacity-35 saturate-40' : '')
  return (
    <div
      className={
        'grid min-h-[52px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-(--line) py-2 transition-[background-color] duration-150 hover:bg-(--color-accent)/6 data-[done=true]:hover:bg-(--color-surface-hover)/70 motion-reduce:transition-none max-sm:gap-x-1 ' +
        (chain ? 'px-[7px] last:border-b-0 max-sm:px-0' : 'px-4 max-sm:px-1')
      }
      data-quest-id={q.id}
      data-branch={line?.branch ? true : undefined}
      data-connected={line?.drawn.join(' ') || undefined}
      data-done={done}
    >
      <div
        className={`flex items-center self-stretch max-sm:[--checkbox-px:4px] ${rowIndent[depth]}`}
      >
        {line?.branch && (
          <span className="relative w-8 self-stretch max-sm:w-6">
            <VerticalLine up={line.branch.up} down={line.branch.down} />
            {line.branch.tick && (
              <span className="absolute start-1/2 top-1/2 h-px w-[calc(100%-6px)] bg-(--color-border-strong)" />
            )}
          </span>
        )}
        <span className="relative flex items-center self-stretch">
          {line && <VerticalLine up={line.up} down={line.down} />}
          <WCheckBox checked={done} busy={busy} onCheckedChange={() => void toggle(q.id)} />
        </span>
      </div>
      <div className={`min-w-0 ${contentClass}`}>
        <span className="min-w-0 text-[15px] font-medium wrap-anywhere max-sm:text-sm">
          <QuestName q={q} list={list} wide={wide} language={language} inSeries={inSeries} />
          <Version value={q.version} />
          <span className="ms-1 inline-flex align-middle">
            {search && (
              <WTooltip text={t('quests.guide', { site: search.site })}>
                <a
                  className="inline-grid size-7 place-items-center rounded-md text-(--color-muted) hover:bg-(--color-selection) hover:text-(--color-accent)"
                  target="_blank"
                  rel="noreferrer"
                  href={search.href}
                >
                  <WSvg name="search" size={16} />
                </a>
              </WTooltip>
            )}
          </span>
        </span>
      </div>
      <div
        className={`flex items-center justify-end gap-x-1 max-sm:flex-col max-sm:items-end ${contentClass}`}
      >
        {q.rewards.length > 0 && <Reward q={q} catalog={catalog} language={language} />}
        {q.achievementUnits.length > 0 && (
          <QuestAchievements q={q} list={list} language={language} />
        )}
      </div>
    </div>
  )
}

type Row = { depth: number } & (
  | {
      key: string
      title: string
      kind?: number
      series?: string
    }
  | { key: number; quest: Quest; chain?: QuestChain; inSeries: boolean }
)

export function QuestRows(props: Props) {
  const { t } = useTranslation()
  const busy = useDelayedLoading(useQuestStore((s) => s.busy))
  const viewport = useRef<HTMLDivElement>(null)
  const filters = useQuestStore((s) => s.view.filters)
  const grouped = !filters.kind
  const revision = useQuestStore((s) => s.revision)
  const clearFilters = useQuestStore((s) => s.clearFilters)
  const closed = useQuestStore((s) => s.view.collapsedGroups)
  const toggleGroup = useQuestStore((s) => s.toggleGroup)
  const { list } = props
  const { rows, count } = useMemo(() => {
    const rows: Row[] = []
    const depth = grouped ? 1 : 0
    let count = 0
    for (const [id, items] of list.sections) {
      count += items.length
      if (grouped) {
        const key = 'kind-' + id
        rows.push({
          key,
          depth: 0,
          kind: id,
          title: list.kindLabels.get(String(id))!,
        })
        if (closed.includes(key)) continue
      }
      const groups = new Map<string | number, Quest[]>()
      for (const q of items) {
        // A shared series name alone must not pull a later release ahead of older quests.
        const key = q.series && !list.chains.has(q.id) ? q.series + '-' + q.version : q.id
        const group = groups.get(key)
        if (group) group.push(q)
        else groups.set(key, [q])
      }
      for (const [series, members] of groups) {
        const showSeries = typeof series === 'string' && members.length > 1
        if (showSeries) {
          const key = series + '-' + id
          rows.push({
            key,
            depth,
            series: members[0].series,
            title: t('quests.' + members[0].series),
          })
          if (closed.includes(key)) continue
        }
        for (const quest of members) {
          const chain = list.chains.get(quest.id)
          if (chain && chain.members[0] !== quest) continue
          rows.push({
            key: quest.id,
            depth: showSeries ? depth + 1 : depth,
            inSeries: showSeries,
            quest,
            chain,
          })
        }
      }
    }
    return { rows, count }
  }, [list, grouped, closed, t])
  const virtualizer = useArchiveVirtualizer(
    viewport,
    useQuestStore,
    JSON.stringify([revision, filters]),
    {
      count: rows.length,
      getItemKey: (index) => rows[index].key,
      estimateSize: (index) => {
        const row = rows[index]
        if (!('quest' in row)) return 40
        return row.chain ? row.chain.members.length * 52 + 38 : 52
      },
    },
  )
  const wide = (virtualizer.scrollRect?.width ?? 0) >= 700
  return (
    <WScrollArea
      ref={viewport}
      className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-lg [overflow-anchor:none]"
      data-testid="quest-list"
      data-count={count}
    >
      {rows.length ? (
        <div
          className="relative box-content overflow-clip rounded-lg border border-(--line) bg-(--color-surface)"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map(({ index, key, start }) => {
            const row = rows[index]
            return (
              <div
                key={key}
                ref={virtualizer.measureElement}
                data-index={index}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${start}px)` }}
              >
                {'quest' in row && row.chain ? (
                  <div className="px-2 py-1.5 max-sm:px-[3px]" data-chain={row.chain.type}>
                    <div className="overflow-clip rounded-lg border border-(--color-border) bg-(--color-surface-soft)">
                      <div className="px-3 py-1 text-xs font-medium text-(--color-muted)">
                        {t('quests.' + row.chain.type)}
                      </div>
                      <div className="bg-(--color-surface)">
                        {row.chain.members.map((q) => (
                          <QuestRow
                            busy={busy}
                            key={q.id}
                            q={q}
                            depth={row.depth}
                            wide={wide}
                            {...props}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                ) : 'quest' in row ? (
                  <QuestRow
                    busy={busy}
                    q={row.quest}
                    depth={row.depth}
                    inSeries={row.inSeries}
                    wide={wide}
                    {...props}
                  />
                ) : (
                  <WButton
                    data-quest-kind={row.kind}
                    data-quest-series={row.series}
                    data-expanded={!closed.includes(row.key)}
                    className={
                      'relative flex w-full items-center gap-2 border-b border-(--line) px-4 text-sm hover:bg-(--color-surface-hover) max-sm:gap-1 max-sm:px-1 ' +
                      (row.kind !== undefined
                        ? 'bg-(--color-surface-soft) py-2.5 font-semibold text-(--color-accent)'
                        : 'py-2 text-(--color-muted)')
                    }
                    onClick={() => toggleGroup(row.key)}
                  >
                    <span
                      className={
                        row.kind !== undefined
                          ? 'absolute start-0 grid w-[43px] place-items-center max-sm:w-[19px]'
                          : `grid w-8 shrink-0 place-items-center max-sm:w-6 ${rowIndent[row.depth]}`
                      }
                    >
                      <WSvg
                        name={closed.includes(row.key) ? 'chevron-right' : 'chevron-down'}
                        size={16}
                      />
                    </span>
                    {row.kind !== undefined && (
                      <span
                        className={`grid w-8 shrink-0 place-items-center max-sm:w-6 ${rowIndent[1]}`}
                      >
                        <QuestIcon id={row.kind} />
                      </span>
                    )}
                    <QuestText
                      text={row.title}
                      query={
                        row.series === 'couriers' ? list.courierTerms : row.series ? list.query : ''
                      }
                    />
                  </WButton>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <ArchiveNoMatches title={t('quests.empty')} onClear={clearFilters} />
      )}
    </WScrollArea>
  )
}
