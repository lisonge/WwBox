import { z } from 'zod'
import { mapEchoCosts, type MapBase, type GravityType } from './types.ts'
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
  panelWidth: null as number | null,
  listScrollTop: 0,
  routeEnabled: false,
}
export type Session = typeof initialSession
export type MapScope = Pick<Session, 'stateId' | 'gravity' | 'levelId'>
const fields = z
  .object({
    stateId: z.number(),
    levelId: z.string().nullable(),
    gravity: z.union([z.literal(1), z.literal(2)]),
    echoes: z.array(z.string()),
    sonatas: z.array(z.string()),
    costs: z.array(z.number()),
    hideLocal: z.boolean(),
    hideOtherFloorEchoes: z.boolean(),
    scale: z.number(),
    floorList: z.boolean(),
    collapsed: z.boolean(),
    sheetOpen: z.boolean(),
    viewport: z
      .object({
        center: z.tuple([z.number(), z.number()]),
        zoom: z.number().min(-15).max(3),
      })
      .nullable()
      .catch(null),
    panelWidth: z.number().nullable(),
    listScrollTop: z.number().nonnegative(),
    routeEnabled: z.boolean(),
  })
  .partial()

const keys = Object.keys(initialSession) as (keyof Session)[]
export function selectSession(state: Session): Session {
  return Object.fromEntries(keys.map((key) => [key, state[key]])) as Session
}

export function sessionSchema(d: MapBase) {
  return fields.transform((saved): Session => {
    const s = { ...initialSession, ...saved }
    const state =
      d.states.find((m) => m.id === s.stateId) ??
      d.states.find((m) => m.id === MAIN_MAP_STATE_ID) ??
      d.states[0]
    const floor = state.layeredMaps.flatMap((m) => m.floors).find((f) => f.id === s.levelId)
    const ids = (requested: string[], options: { id: string }[]) => {
      const selected = new Set(requested)
      return options.filter((e) => selected.has(e.id)).map((e) => e.id)
    }
    const echoes = ids(s.echoes, d.echoes)
    return {
      ...s,
      stateId: state.id,
      levelId: floor?.id ?? null,
      gravity: hasGravityMap(state) ? s.gravity : 1,
      echoes,
      sonatas: ids(s.sonatas, d.sonatas),
      costs: mapEchoCosts.filter((c) => s.costs.includes(c)),
      scale: canvasScale(s.scale),
      routeEnabled: s.routeEnabled && echoes.length > 0,
    }
  })
}
