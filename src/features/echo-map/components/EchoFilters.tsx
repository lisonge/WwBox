import { useShallow } from 'zustand/react/shallow'
import { mapEchoCosts } from '../domain/types.ts'
import { useMemo, useState, useRef } from 'react'
import { useEchoHistory } from '#src/stores/echo-map/search-history.ts'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import { button, Tool } from './controls.tsx'
import { SelectedEchoes } from './SelectedEchoes.tsx'
import { useTranslation } from 'react-i18next'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { WCheckBox } from '#src/components/ui/WCheckBox.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WInput } from '#src/components/ui/WInput.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSwitch } from '#src/components/ui/WSwitch.tsx'
import { WMultiSelect } from '#src/components/ui/WMultiSelect.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { selectEchoDefinitions, echoLocationCoverage } from '../domain/explorer-selectors.ts'
import { searchEchoes } from '../domain/echo-search.ts'

function MapDisplayOptions() {
  const { t } = useTranslation()
  const { session, hideLocal, hideOtherFloorEchoes } = useExplorer(
    useShallow(({ session, hideLocal, hideOtherFloorEchoes }) => ({
      session,
      hideLocal,
      hideOtherFloorEchoes,
    })),
  )
  return (
    <div data-testid="map-display-options" className="px-1">
      <WSwitch checked={hideLocal} onCheckedChange={(hideLocal) => session({ hideLocal })}>
        {t('echoMap.fast')}
      </WSwitch>
      <WSwitch
        checked={hideOtherFloorEchoes}
        onCheckedChange={(hideOtherFloorEchoes) => session({ hideOtherFloorEchoes })}
      >
        {t('echoMap.hideOtherFloorEchoes')}
      </WSwitch>
    </div>
  )
}

function EchoSearch({
  history,
  showHistory,
}: {
  history: boolean
  showHistory: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const { search, setSearch } = useExplorer(
    useShallow(({ search, setSearch }) => ({ search, setSearch })),
  )
  const { entries, record, remove } = useEchoHistory()
  const anchor = useRef<HTMLDivElement>(null)
  return (
    <div ref={anchor} className="flex gap-1">
      <WInput
        onFocus={() => showHistory(true)}
        onClick={() => showHistory(true)}
        className="min-w-0 flex-1"
        type="search"
        placeholder={t('echoMap.search')}
        value={search}
        onChange={(e) => {
          showHistory(false)
          setSearch(e.target.value)
        }}
        data-testid="echo-search"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) record(search)
        }}
      />
      {!!entries.length && (
        <Tool
          icon="chevron-down"
          text={t('echoMap.recent')}
          onClick={() => showHistory(!history)}
        />
      )}
      <WPopover
        open={history && !!entries.length}
        anchorRef={anchor}
        onOpenChange={showHistory}
        placement="bottom-end"
        className="w-60! text-sm [--popover-padding:0.5rem]"
      >
        <div className="px-1 py-2 text-xs text-(--color-muted)">{t('echoMap.recent')}</div>
        <WScrollArea className="max-h-56">
          {entries.map((entry) => (
            <div key={entry} className="flex items-center">
              <WButton
                className="flex-1 truncate rounded-md p-2 text-left hover:bg-(--color-surface-hover)"
                onClick={() => {
                  setSearch(entry)
                  record(entry)
                  showHistory(false)
                }}
              >
                {entry}
              </WButton>
              <Tool
                icon="x"
                text={t('echoMap.delete')}
                onClick={() => {
                  remove(entry)
                  if (entries.length === 1) showHistory(false)
                }}
              />
            </div>
          ))}
        </WScrollArea>
      </WPopover>
    </div>
  )
}
function CostFilters() {
  const { t } = useTranslation()
  const { costs, toggleCost, resetFilters } = useExplorer(
    useShallow(({ costs, toggleCost, resetFilters }) => ({ costs, toggleCost, resetFilters })),
  )
  return (
    <>
      {mapEchoCosts.map((cost) => (
        <WButton
          key={cost}
          data-selected={costs.includes(cost)}
          className={button + ' min-h-7! px-2! text-xs!'}
          onClick={() => toggleCost(cost)}
        >
          C{cost}
        </WButton>
      ))}
      <Tool
        icon="rotate-ccw"
        text={t('echoMap.reset')}
        className="size-7! border border-(--color-border)"
        onClick={resetFilters}
      />
    </>
  )
}

export function EchoFilters() {
  const { t } = useTranslation()
  const { data, sonatas, costs, echoes, search, session, toggleEchoes } = useExplorer(
    useShallow(({ data, sonatas, costs, echoes, search, session, toggleEchoes }) => ({
      data,
      sonatas,
      costs,
      echoes,
      search,
      session,
      toggleEchoes,
    })),
  )
  const { stateId, gravity } = useExplorer(
    useShallow(({ stateId, gravity }) => ({ stateId, gravity })),
  )
  const [history, showHistory] = useState(false)
  const dataset = data!
  const record = useEchoHistory((s) => s.record)
  const coverage = useMemo(
    () => echoLocationCoverage(dataset.echoLocations, stateId, gravity, dataset),
    [stateId, gravity, dataset],
  )
  const visible = useMemo(
    () => searchEchoes(selectEchoDefinitions(dataset.echoes, sonatas, costs), search),
    [dataset, sonatas, costs, search],
  )
  const selected = new Set(echoes)
  const count = visible.filter((e) => selected.has(e.id)).length
  return (
    <>
      <WScrollArea className="grid min-h-0 gap-2 px-3 pt-2 [@media(max-height:420px)]:gap-1 [@media(max-height:420px)]:pt-1">
        <MapDisplayOptions />
        <WMultiSelect
          placeholder={t('echoMap.sonata')}
          options={dataset.sonatas}
          values={sonatas}
          onChange={(sonatas) => session({ sonatas })}
        />
        <EchoSearch history={history} showHistory={showHistory} />
        <div className="flex items-center gap-1.5">
          <WCheckBox
            ref={(el) => {
              if (el) el.indeterminate = count > 0 && count < visible.length
            }}
            onCheckedChange={(checked) =>
              toggleEchoes(
                visible.map((c) => c.id),
                checked,
              )
            }
            disabled={!visible.length}
            checked={!!count && count === visible.length}
          >
            {count} / {visible.length}
          </WCheckBox>
          <div className="flex-1" />
          <CostFilters />
        </div>
      </WScrollArea>
      <div className="relative min-h-[calc(var(--panel-height)+3.75rem)] flex-1 overflow-clip [--panel-height:calc(8.75rem+1px)] [--list-end:calc(var(--panel-height)+0.5rem)] [&>.os-scrollbar-vertical]:bottom-(--panel-height)!">
        <WScrollArea
          scrollbarsInParent
          className="h-full scroll-pb-(--list-end) px-2 pt-2"
          data-testid="echo-list"
        >
          {!visible.length && (
            <div className="p-5 text-center text-sm text-(--color-muted)">{t('echoMap.empty')}</div>
          )}
          {visible.map((e) => {
            const stats = coverage.get(e.id)!
            return (
              <WCheckBox
                key={e.id}
                className="flex! h-13 w-full rounded-md! not-first:mt-0.5 has-checked:bg-(--color-selection) [&_.w-checkbox-label]:min-w-0 [&_.w-checkbox-label]:flex-1"
                checked={selected.has(e.id)}
                onCheckedChange={(v) => {
                  showHistory(false)
                  if (v) record(search)
                  toggleEchoes([e.id], v)
                }}
              >
                <span className="flex items-center gap-2">
                  <img
                    loading="lazy"
                    src={e.iconUrl}
                    className="size-9 rounded-md bg-(--color-surface-soft) object-contain"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{e.name}</span>
                    <span className="text-xs text-(--color-muted)">C{e.cost}</span>
                  </span>
                  <WTooltip text={t('echoMap.coverage', { count: stats.stateCount })}>
                    <span
                      data-away={!stats.current}
                      className="text-xs text-(--color-muted) data-[away=true]:font-semibold data-[away=true]:text-(--color-accent)"
                    >
                      {stats.current} / {stats.total}
                    </span>
                  </WTooltip>
                </span>
              </WCheckBox>
            )
          })}
          <div className="h-(--list-end)" />
        </WScrollArea>
        <SelectedEchoes />
      </div>
    </>
  )
}
