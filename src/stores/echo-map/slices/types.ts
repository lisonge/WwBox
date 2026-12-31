import type { StateCreator } from 'zustand'
import type { Session, MapScope } from '#src/features/echo-map/domain/session.ts'
import type { MapBase, MapDataset, RoutePlanResult } from '#src/features/echo-map/domain/types.ts'
import type { RouteLegDetails } from '#src/features/echo-map/route/route-legs.ts'
import type { EchoRegion } from '#src/features/echo-map/domain/echo-regions.ts'

export interface SessionSlice {
  base: MapBase | null
  data: MapDataset | null
  failed: boolean
  panel: boolean
  compact: boolean
  resize: (compact: boolean) => void
  connect: (token?: string) => () => void
  reload: () => Promise<void>
  session: (
    patch: Partial<
      Pick<
        Session,
        | 'hideLocal'
        | 'hideOtherFloorEchoes'
        | 'scale'
        | 'floorList'
        | 'viewport'
        | 'sonatas'
        | 'panelWidth'
        | 'listScrollTop'
      >
    >,
  ) => void
  setPanelOpen: (open: boolean) => void
  sharedMapUrl: string | null
  share: () => void
  closeShare: () => void
  copyMapLink: (url: string) => Promise<void>
}

export interface NavigationSlice {
  navigate: (id: string) => void
  navigateEchoRegion: (region: EchoRegion) => void
  candidate: string | null
  choose: (id: string | null) => void
  copyLeg: () => Promise<void>
  selected: string[]
  leg: RouteLegDetails | null
  focus: { center: [number, number]; resolution?: number } | null
  view: (scope: MapScope) => void
  select: (ids: string[], leg?: RouteLegDetails | null) => void
  locate: (center: [number, number]) => void
}

type FloorRequest = { id: string; status: 'loading' | 'error' }

export interface FloorSlice {
  floorRequest: FloorRequest | null
  requestFloor: (id: string | null) => void
  finishFloor: (request: FloorRequest, success: boolean) => void
  floorFailed: (id: string) => void
}

export interface FilterSlice {
  toggleEchoes: (ids: readonly string[], checked: boolean) => void
  toggleCost: (cost: Session['costs'][number]) => void
  resetFilters: () => void
}

export interface RouteSlice {
  planning: Promise<RoutePlanResult> | null
  plan: RoutePlanResult | null
  calculate: () => Promise<void>
  clear: () => void
}

export type Explorer = Session &
  SessionSlice &
  NavigationSlice &
  FloorSlice &
  FilterSlice &
  RouteSlice
export type ExplorerSlice<T> = StateCreator<Explorer, [], [], T>
