import { useShallow } from 'zustand/react/shallow'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { pointIndex } from '../domain/point-index.ts'
import { floorTooltipLabel } from '../domain/game-text.ts'
import {
  mapEchoCosts,
  type GameCoordinate,
  type EchoMapLocation,
  type NavigationPoint,
} from '../domain/types.ts'
import { Tool, button } from './controls.tsx'

const echoNameSize = { minFontSize: 10, maxFontSize: 13, stepSize: 0.5 }

function xyz(c: GameCoordinate | null) {
  return c ? [c.x, c.y, c.z].map(Math.round).join(', ') : '—'
}

function PointInfo({ point: p }: { point: EchoMapLocation | NavigationPoint }) {
  const { t } = useTranslation()
  const { data, echoes } = useExplorer(useShallow(({ data, echoes }) => ({ data, echoes })))
  const dataset = data!
  const floor = dataset.states
    .find((s) => s.id === p.stateId)
    ?.layeredMaps.flatMap((m) => m.floors)
    .find((f) => f.id === p.levelId)
  const members =
    'mode' in p
      ? []
      : p.members.map((m) => ({
          ...m,
          echo: pointIndex(dataset).echoes.get(m.echoId),
        }))
  const coordinate = xyz(p.gameCoordinate)
  const canTeleport = 'mode' in p && p.mode === 'fast-travel'
  const arrival = canTeleport && p.teleportCoordinate ? xyz(p.teleportCoordinate) : null
  const wild = 'entityIds' in p && !p.markId
  const settlement = 'members' in p && p.settlement
  const description = [
    floor?.name,
    p.gravityType && t(p.gravityType === 2 ? 'echoMap.reverse' : 'echoMap.normal'),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div
      className="grid grid-cols-1 gap-3 text-sm"
      data-testid="point-info"
      data-settlement={settlement ? settlement.kind : undefined}
    >
      <div className="flex items-center gap-3">
        {p.iconUrl && (
          <img
            className="size-11 shrink-0 rounded-lg bg-(--color-surface-soft) object-contain p-1"
            src={p.iconUrl}
          />
        )}
        {wild ? (
          <>
            <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
              <div className="font-semibold">
                {t('echoMap.composition', {
                  types: members.length,
                  count: members.reduce((sum, m) => sum + m.count, 0),
                })}
              </div>
              {description && <div className="text-xs text-(--color-muted)">{description}</div>}
            </div>
            <div className="shrink-0 pr-3 text-xs whitespace-nowrap text-(--color-muted) tabular-nums">
              {coordinate}
            </div>
          </>
        ) : (
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-1">
            <div className="flex items-center gap-2 font-semibold">
              <WEllipsis autoSize={{ minFontSize: 12, maxFontSize: 14, stepSize: 0.5 }}>
                {p.typeName}
              </WEllipsis>
              {'mode' in p && (
                <span
                  data-teleport={canTeleport}
                  className="shrink-0 rounded-md bg-(--color-surface-soft) px-1.5 py-0.5 text-[11px] leading-4 font-medium text-(--color-muted) data-[teleport=true]:bg-(--color-selection) data-[teleport=true]:text-(--color-accent)"
                >
                  {t(canTeleport ? 'echoMap.fastTravel' : 'echoMap.noTeleport')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-(--color-muted)">
              <span className="shrink-0 tabular-nums">{coordinate}</span>
              {description && <WEllipsis>{description}</WEllipsis>}
            </div>
          </div>
        )}
      </div>
      {settlement && (
        <div className="grid gap-1 rounded-lg bg-(--color-surface-soft) px-3 py-2 text-xs">
          <span className="font-medium">
            {t('echoMap.dailyEnemies', { types: members.length, count: settlement.dailyLimit })}
          </span>
          <span className="text-(--color-muted)">{t('echoMap.spawnCounts')}</span>
        </div>
      )}
      {arrival && arrival !== coordinate && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-(--color-surface-soft) px-3 py-2.5 text-xs">
          <span className="text-(--color-muted)">{t('echoMap.arrival')}</span>
          <span className="font-medium text-(--color-accent) tabular-nums">{arrival}</span>
        </div>
      )}
      {mapEchoCosts.map((cost) => {
        const group = members.filter((m) => m.echo?.cost === cost)
        return group.length ? (
          <div key={cost}>
            <div className="mb-1.5 text-xs font-semibold text-(--color-muted)">C{cost}</div>
            <div className="flex flex-wrap gap-2">
              {group.map((m) => (
                <div
                  key={m.echoId}
                  data-selected={echoes.includes(m.echoId)}
                  className="flex max-w-full min-w-[calc(50%-0.25rem)] flex-auto items-center gap-1.5 rounded-lg border border-(--color-border) px-1 py-1.5 data-[selected=true]:border-(--color-accent) data-[selected=true]:bg-(--color-selection)"
                >
                  <img src={m.echo?.iconUrl} className="size-7 shrink-0 object-contain" />
                  {/* Let the minimum-size name determine wrapping independently of the fitted text. */}
                  <div
                    data-name={m.echo?.name}
                    style={{ fontSize: echoNameSize.minFontSize }}
                    className="min-w-0 flex-auto leading-4 before:invisible before:block before:h-0 before:truncate before:content-[attr(data-name)]"
                  >
                    <WEllipsis autoSize={echoNameSize} className="[contain:inline-size]">
                      {m.echo?.name ?? ''}
                    </WEllipsis>
                    {(wild || settlement) && (
                      <div className="text-xs text-(--color-muted) tabular-nums">×{m.count}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null
      })}
    </div>
  )
}
export function PointDetails({ anchor }: { anchor: RefObject<HTMLSpanElement | null> }) {
  const { t } = useTranslation()
  const { data, selected, candidate, choose, select, leg, copyLeg, panel, levelId, stateId } =
    useExplorer(
      useShallow(
        ({ data, selected, candidate, choose, select, leg, copyLeg, panel, levelId, stateId }) => ({
          data,
          selected,
          candidate,
          choose,
          select,
          leg,
          copyLeg,
          panel,
          levelId,
          stateId,
        }),
      ),
    )
  if (!data || (!leg && !selected.length)) return null
  const list = pointIndex(data).select(selected)
  if (!leg && !list.length) return null
  const point = list.length === 1 ? list[0] : list.find((p) => p.id === candidate)
  const byFloor = new Map<string | null, typeof list>()
  for (const p of list) {
    const group = byFloor.get(p.levelId)
    if (group) group.push(p)
    else byFloor.set(p.levelId, [p])
  }
  const floors = [...byFloor].sort(([a], [b]) => Number(b === levelId) - Number(a === levelId))
  const state = data.states.find((s) => s.id === stateId)!
  function floorName(id: string | null) {
    if (id === null) return t('echoMap.baseMap')
    for (const layer of state.layeredMaps) {
      const floor = layer.floors.find((f) => f.id === id)
      if (floor) return floorTooltipLabel(layer.name, floor.name)
    }
  }
  return (
    <WPopover
      open
      anchorRef={anchor}
      placement="top"
      offset={18}
      onOpenChange={(open) => {
        if (!open) select([])
      }}
      data-testid="point-details"
      className="w-84! rounded-xl! [--popover-padding:0.75rem_1rem_1rem]"
      content={
        <>
          <div className="mb-3 flex items-center gap-2 border-b border-(--color-border) pb-2 text-sm font-semibold">
            {point && list.length > 1 && (
              <Tool
                icon="arrow-left"
                data-testid="back-to-points"
                text={t('echoMap.previous')}
                onClick={() => choose(null)}
              />
            )}
            <span className="flex-1">
              {leg
                ? t('echoMap.route')
                : point || floors.length > 1
                  ? t('echoMap.details')
                  : t('echoMap.adjacent', { count: list.length })}
            </span>
            <Tool icon="x" text={t('common.close')} onClick={() => select([])} />
          </div>
          <WScrollArea
            className={
              panel
                ? 'max-h-[42dvh] sidebar-overlay:max-h-[max(80px,calc(38dvh-132px))]'
                : 'max-h-[50dvh]'
            }
          >
            {leg ? (
              <div className="grid gap-3 text-sm">
                <div className="text-(--color-accent)">
                  {leg.pointIndex + 1} / {leg.pointCount} · {t('echoMap.' + leg.type)} ·{' '}
                  {leg.distance.toFixed(2)} m
                </div>
                {[leg.from, leg.to].map((p) => (
                  <div key={p.id}>
                    {p.name}
                    <div className="text-xs text-(--color-muted)">{xyz(p.coordinate)}</div>
                  </div>
                ))}
                {leg.previousDistance !== null && leg.previous && (
                  <div className="text-xs">
                    {leg.previous.name} → {leg.to.name} · {leg.previousDistance.toFixed(2)} m
                  </div>
                )}
                <WButton className={button} onClick={copyLeg}>
                  {t('echoMap.copyLeg')}
                </WButton>
              </div>
            ) : point ? (
              <PointInfo point={point} />
            ) : (
              floors.map(([id, group]) => (
                <div key={id ?? 'base'} className="grid gap-2 not-last:mb-3">
                  {floors.length > 1 && (
                    <div
                      data-testid="point-floor"
                      className="text-xs font-semibold text-(--color-muted)"
                    >
                      {floorName(id)}
                    </div>
                  )}
                  {group.map((p) => (
                    <WButton
                      key={p.id}
                      data-testid="point-option"
                      onClick={() => choose(p.id)}
                      className="grid w-full gap-1 rounded-lg border border-(--color-border) px-3 py-2.5 text-left text-sm wrap-anywhere hover:bg-(--color-surface-hover)"
                    >
                      <span className="font-medium">{p.typeName}</span>
                      <span className="text-xs text-(--color-muted)">
                        {'mode' in p ? t('echoMap.navigation') : t('echoMap.echo')} ·{' '}
                        {xyz(p.gameCoordinate)}
                      </span>
                    </WButton>
                  ))}
                </div>
              ))
            )}
          </WScrollArea>
        </>
      }
    />
  )
}
