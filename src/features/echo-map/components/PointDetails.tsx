import { useShallow } from 'zustand/react/shallow'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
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

function xyz(c: GameCoordinate | null) {
  return c ? [c.x, c.y, c.z].map(Math.round).join(', ') : '—'
}

function PointInfo({ point: p }: { point: EchoMapLocation | NavigationPoint }) {
  const { t } = useTranslation()
  const { data, locate, echoes } = useExplorer(
    useShallow(({ data, locate, echoes }) => ({ data, locate, echoes })),
  )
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
  const arrival = 'mode' in p && p.teleportCoordinate
  const wild = 'entityIds' in p && !p.markId
  const settlement = 'members' in p && p.settlement
  const description = [
    floor?.name,
    p.gravityType && t(p.gravityType === 2 ? 'echoMap.reverse' : 'echoMap.normal'),
    'mode' in p && t(p.mode === 'fast-travel' ? 'echoMap.teleport' : 'echoMap.noTeleport'),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div
      className="grid gap-3 text-sm"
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
        <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
          <div className="font-semibold">
            {wild
              ? t('echoMap.composition', {
                  types: members.length,
                  count: members.reduce((sum, m) => sum + m.count, 0),
                })
              : p.typeName}
          </div>
          <div className="text-xs text-(--color-muted) tabular-nums">{xyz(p.gameCoordinate)}</div>
          {description && <div className="text-xs text-(--color-muted)">{description}</div>}
        </div>
        <Tool
          icon="map-pin"
          text={t('echoMap.position')}
          onClick={() => locate([p.coordinate.mapX, p.coordinate.mapY])}
        />
      </div>
      {settlement && (
        <div className="grid gap-1 rounded-lg bg-(--color-surface-soft) px-3 py-2 text-xs">
          <span className="font-medium">
            {t('echoMap.dailyEnemies', { types: members.length, count: settlement.dailyLimit })}
          </span>
          <span className="text-(--color-muted)">{t('echoMap.spawnCounts')}</span>
        </div>
      )}
      {arrival && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-(--color-surface-soft) px-3 py-2.5 text-xs">
          <span className="text-(--color-muted)">{t('echoMap.arrival')}</span>
          <span className="font-medium text-(--color-accent) tabular-nums">{xyz(arrival)}</span>
        </div>
      )}
      {mapEchoCosts.map((cost) => {
        const group = members.filter((m) => m.echo?.cost === cost)
        return group.length ? (
          <div key={cost}>
            <div className="mb-1.5 text-xs font-semibold text-(--color-muted)">C{cost}</div>
            <div className="grid grid-cols-2 gap-2">
              {group.map((m) => (
                <div
                  key={m.echoId}
                  data-selected={echoes.includes(m.echoId)}
                  className="flex min-w-0 items-center gap-1.5 rounded-lg border border-(--color-border) p-1.5 text-xs data-[selected=true]:border-(--color-accent) data-[selected=true]:bg-(--color-selection)"
                >
                  <img src={m.echo?.iconUrl} className="size-7" />
                  <span className="min-w-0 flex-1 wrap-anywhere">{m.echo?.name}</span>
                  {(wild || settlement) && (
                    <span className="shrink-0 tabular-nums">×{m.count}</span>
                  )}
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
