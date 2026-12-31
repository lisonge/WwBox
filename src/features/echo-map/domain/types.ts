import type { AppLanguage } from '#src/i18n/resources.ts'

export type NonEmptyArray<T> = [T, ...T[]]

export type GravityType = 1 | 2

export interface SonataEffect {
  id: string
  name: string
  iconUrl: string
  textId: string
  sourceUrl: string
  c1EchoIds: string[]
  c3EchoIds: string[]
  c4EchoIds: string[]
}

export const mapEchoCosts = [1, 3] as const
export const echoCosts = [...mapEchoCosts, 4] as const
export type EchoCost = (typeof echoCosts)[number]

export interface EchoDefinition {
  id: string
  name: string
  iconUrl: string
  sonataIds: NonEmptyArray<string>
  cost: EchoCost
  parentId?: string
  textId: string
  sourceUrl: string
}

export interface GameCoordinate {
  x: number
  y: number
  z: number
}

export interface OfficialCoordinate {
  rawX: number
  rawY: number
  mapX: number
  mapY: number
}

export interface MapFloorDefinition {
  id: string
  name: string
  layeredMapId: string
  tiles: string[]
}

export interface FloorCoverageTile {
  tile: string
  size: number
  // Row-major occupied pixel intervals, inclusive start and exclusive end.
  runs: [number, number][]
}

export interface LayeredMapDefinition {
  id: string
  name: string
  floors: MapFloorDefinition[]
  coverage: FloorCoverageTile[]
}

export interface TileExtent {
  minTileX: number
  minTileY: number
  maxTileX: number
  maxTileY: number
  extent: [number, number, number, number]
}

export interface MapStateDefinition {
  id: number
  name: string
  tileIds: string[]
  gravityTiles: string[]
  tileExtent: TileExtent
  layeredMaps: LayeredMapDefinition[]
}

export interface MapLocationBase {
  id: string
  stateId: number
  countryId: number | null
  coordinate: OfficialCoordinate
}

// Text-only navigation anchors do not carry game height or route eligibility.
export interface RegionLabel extends MapLocationBase {
  textId: string
  name: string
  countryId: number
  level: number
}

export interface MapNavigationCountry {
  textId: string
  id: number
  name: string
  regionIds: string[]
  groups: {
    textId: string
    id: string
    name: string
    regionIds: string[]
  }[]
}

export interface PointLocationBase extends MapLocationBase {
  gravityType: GravityType | null
  typeName: string
  iconUrl: string
  levelId: string | null
  gameCoordinate: GameCoordinate
}
export interface EchoMember {
  echoId: string
  count: number
}
export interface EchoMapLocation extends PointLocationBase {
  markId?: string
  settlement?: {
    kind: 'NightmareSpawnPoint' | 'MonsterSettlement'
    dailyLimit: number
  }
  entityIds: number[]
  members: EchoMember[]
}
export type MapDisplayTier = 'always' | 'teleport' | 'nonTeleport'
export interface NavigationPoint extends PointLocationBase {
  textId: string
  typeId: string
  pointType: 'central-beacon' | 'small-beacon' | 'weekly-boss' | 'normal-boss' | 'landmark'
  kind: 'boss' | 'entrance' | 'landmark'
  mode: 'fast-travel' | 'entrance' | 'landmark'
  teleportCoordinate?: GameCoordinate
}

export type MapDisplayPoint =
  | { category: 'echo'; location: EchoMapLocation }
  | { category: 'navigation'; location: NavigationPoint }
  | { category: 'region-name'; location: RegionLabel }

// Scale is measured in game coordinate units per CSS pixel.
export type MapDisplayPolicy =
  | { kind: 'always' }
  | { kind: 'detail'; maxGameUnitsPerPixel: number }
  | { kind: 'overview'; minGameUnitsPerPixel: number }

export interface RouteConnector {
  id: string
  name: string
  stateId: number
  fromLevelId: string | null
  toLevelId: string | null
  from: GameCoordinate
  to: GameCoordinate
  traversalCost: number
}

export interface SourceManifest {
  generatedAt: string
  gameFetchedAt: string
  gameRevision: string
  textureRevision: string
  mapFetchedAt: string
  mapResourceHash: string
  tileUrls: Record<string, string>
  // Requested image width in pixels; geographic tile size is always 850 game units.
  tileWidth: number
  coordinateRate: number
  coordinateScaleBase: number
  sourceUrls: {
    officialMap: string
  }
}

export interface MapDataset {
  language?: AppLanguage
  version: 3
  source: SourceManifest
  sonatas: SonataEffect[]
  echoes: EchoDefinition[]
  states: MapStateDefinition[]
  mapNavigation: MapNavigationCountry[]
  regionLabels: RegionLabel[]
  echoLocations: EchoMapLocation[]
  navigationPoints: NavigationPoint[]
  connectors: RouteConnector[]
}

export type MapBase = Pick<MapDataset, 'version' | 'source' | 'states'> & {
  echoes: { id: string }[]
  sonatas: { id: string }[]
}
export type MapCoverage = Record<string, FloorCoverageTile[]>

export type MapPointLocations = Pick<
  MapDataset,
  'echoLocations' | 'navigationPoints' | 'regionLabels' | 'mapNavigation' | 'connectors'
> & { gameRevision: string }
export interface MapData extends Pick<MapDataset, 'version' | 'states'> {
  source: Omit<SourceManifest, 'gameFetchedAt' | 'gameRevision' | 'textureRevision'>
}
export interface RoutePoint {
  id: string
  name: string
  echoId: string | null
  stateId: number
  levelId: string | null
  coordinate: GameCoordinate
  mapCoordinate: [number, number]
  /** Original leg heights for an intermediate point in a cropped export. */
  cropHeights?: [number, number]
  isTeleportArrival?: true
  connector?: RouteConnector
  endpoint?: { kind: 'connector'; id: string } | { kind: 'boundary'; index: number }
  members?: {
    echoId: string
    name: string
    count: number
  }[]
}

export interface RouteResult {
  points: (RoutePoint & { teleportFrom?: RoutePoint; walkColor?: string })[]
  totalCost: number
  algorithm: 'exact' | 'nearest-neighbor-2opt'
  startPointId: string | null
}

export interface RoutePlanGroup {
  id: string
  exportAreaId?: string
  stateId: number
  levelId: string | null
  gravityType: GravityType
  label: string
  mapName: string
  echoCount: number
  route: RouteResult
}

export interface RoutePlanResult {
  groups: RoutePlanGroup[]
  totalCost: number
  totalPoints: number
}
