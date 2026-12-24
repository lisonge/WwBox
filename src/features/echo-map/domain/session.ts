import { mapEchoCosts, type MapDataset, type GravityType } from './types.ts'
import { hasGravityMap } from './gravity.ts'
import { MAIN_MAP_STATE_ID } from './point-region.ts'

export interface MapViewportState {
  center: [number, number]
  visibleCenter?: [number, number]
  zoom: number
}

export function canvasScale(n: number) {
  return Number.isFinite(n) ? Math.max(50, Math.min(150, Math.round(n / 5) * 5)) : 100
}
export const initialSession = {
  stateId: MAIN_MAP_STATE_ID,
  levelId: null as string | null,
  gravity: 1 as GravityType,
  echoes: [] as string[],
  sonatas: [] as string[],
  costs: [] as (typeof mapEchoCosts)[number][],
  hideLocal: true,
  hideOtherFloorEchoes: false,
  scale: 100,
  floorList: false,
  collapsed: false,
  sheetOpen: false,
  viewport: null as MapViewportState | null,
}
export type Session = typeof initialSession
export type MapScope = Pick<Session, 'stateId' | 'gravity' | 'levelId'>
export const sessionKey = 'wwbox-map'
export function parseSession(search: string, d: MapDataset): Session {
  const p = new URLSearchParams(search)
  const state =
    d.states.find((s) => s.id === Number(p.get('map'))) ??
    d.states.find((s) => s.id === MAIN_MAP_STATE_ID) ??
    d.states[0]
  const floor = state.layeredMaps.flatMap((m) => m.floors).find((a) => a.id === p.get('floor'))
  const ids = (key: string, options: { id: string }[]) => {
    const requested = new Set(p.getAll(key))
    return options.filter((e) => requested.has(e.id)).map((e) => e.id)
  }
  const v = p.get('view')?.split(',').map(Number)
  return {
    stateId: state.id,
    levelId: floor?.id ?? null,
    gravity: hasGravityMap(state) && p.get('gravity') === '2' ? 2 : 1,
    echoes: ids('echo', d.echoes),
    sonatas: ids('set', d.sonatas),
    costs: mapEchoCosts.filter((c) => p.getAll('cost').includes(String(c))),
    hideLocal: p.get('fast') !== '0',
    hideOtherFloorEchoes: p.get('allFloorEchoes') === '0',
    scale: canvasScale(Number(p.get('canvasScale') ?? 100)),
    floorList: p.get('floorStyle') === 'list',
    collapsed: p.get('panel') === '0',
    sheetOpen: p.get('sheet') === '1',
    viewport:
      v && v.length === 3 && v.every(Number.isFinite) && v[2] >= -15 && v[2] <= 3
        ? { center: [v[0], v[1]], zoom: v[2] }
        : null,
  }
}
export function serializeSession(s: Session) {
  const p = new URLSearchParams()
  if (s.stateId !== MAIN_MAP_STATE_ID) p.set('map', String(s.stateId))
  if (s.levelId) p.set('floor', s.levelId)
  if (s.gravity === 2) p.set('gravity', '2')
  for (const id of s.echoes) p.append('echo', id)
  for (const id of s.sonatas) p.append('set', id)
  for (const cost of s.costs) p.append('cost', String(cost))
  if (s.scale !== 100) p.set('canvasScale', String(s.scale))
  if (s.floorList) p.set('floorStyle', 'list')
  if (s.collapsed) p.set('panel', '0')
  if (s.sheetOpen) p.set('sheet', '1')
  if (!s.hideLocal) p.set('fast', '0')
  if (s.hideOtherFloorEchoes) p.set('allFloorEchoes', '0')
  if (s.viewport)
    p.set('view', [...s.viewport.center, s.viewport.zoom].map((n) => +n.toFixed(5)).join(','))
  return p.toString()
}
