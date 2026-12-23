import Feature from 'ol/Feature.js'
import { asArray } from 'ol/color.js'
import type { FeatureLike } from 'ol/Feature.js'
import Point from 'ol/geom/Point.js'
import type { Extent } from 'ol/extent.js'
import type Projection from 'ol/proj/Projection.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorSource from 'ol/source/Vector.js'
import { EchoCluster, EXPORT_MARKER_SCALE } from './echo-cluster.ts'
import { createFloorBadgeStyles } from './floor-badge.ts'
import Fill from 'ol/style/Fill.js'
import Icon from 'ol/style/Icon.js'
import Style from 'ol/style/Style.js'
import Text from 'ol/style/Text.js'
import { PORTRAIT_MARKER_SIZES } from './portrait-marker.ts'
import type {
  EchoDefinition,
  EchoMapLocation,
  MapDisplayPoint,
  NavigationPoint,
  RegionLabel,
  RouteResult,
} from '../domain/types.ts'
import {
  isMapPointVisibleAtScale,
  isPointVisibleAtScale,
  MAP_POINT_DISPLAY_POLICIES,
} from './point-visibility.ts'
import { gameScaleForResolution } from './map-scale.ts'
import { createMarkerZoomStyles } from './marker-zoom.ts'
import { createPointMarkerStyles } from './point-marker-styles.ts'

const NAVIGATION_MARKER_SIZE = 36
// Reserve a complete range below teleport markers for the icon and its floor badge.
const NON_TELEPORT_Z_INDEX = -4
// Each integer height owns the full range of marker and floor-badge styles.
const NAVIGATION_HEIGHT_Z_INDEX_STEP = 8
const UNUSED_TELEPORT_OPACITY = 0.35

export function mapFeaturePointIds(feature: FeatureLike): string[] | undefined {
  const locations = feature.get('locations') as EchoMapLocation[] | undefined
  if (locations?.length) return locations.map(({ id }) => id)
  const point = feature.get('mapPoint') as MapDisplayPoint | undefined
  return point && point.category !== 'region-name' ? [point.location.id] : undefined
}

export function mapFeaturesPointIds(features: readonly FeatureLike[]): string[] {
  return [...new Set(features.flatMap((feature) => mapFeaturePointIds(feature) ?? []))]
}

export interface PointLayerUpdate {
  levelId: string | null
  echoes?: {
    locations: readonly EchoMapLocation[]
    definitions: readonly EchoDefinition[]
    activeIds?: ReadonlySet<string>
  }
  navigation?: readonly NavigationPoint[]
  labels?: readonly RegionLabel[]
}

export function createPointLayers(
  isMoving: () => boolean = () => false,
  options: {
    exportMode?: boolean
    pixelRatio?: number
    echoGrouping?: 'clustered' | 'individual'
    forceVisibleCategory?: () => 'echo' | 'navigation' | null
    onStyleChange?: () => void
  } = {},
) {
  const echoSource = new VectorSource()
  const exportMarkerScale = options.exportMode ? EXPORT_MARKER_SCALE : 1
  const clusters =
    options.echoGrouping === 'individual'
      ? null
      : new EchoCluster(echoSource, isMoving, options.exportMode)
  const navigationSource = new VectorSource()
  const backgroundEchoSource = new VectorSource()
  const backgroundClusters =
    options.echoGrouping === 'individual'
      ? null
      : new EchoCluster(backgroundEchoSource, isMoving, options.exportMode)
  const backgroundNavigationSource = new VectorSource()
  const labelSource = new VectorSource()
  let selectedLevelId: string | null = null
  const floorBadges = createFloorBadgeStyles(NON_TELEPORT_Z_INDEX)
  let navigationHeightStyles = new WeakMap<Style, Map<number, Style>>()
  function renderedMarkerSize(styles: readonly Style[]): [number, number] {
    for (const style of styles) {
      const image = style.getImage()
      if (!(image instanceof Icon)) continue
      const width = image.getWidth()
      const height = image.getHeight()
      if (width && height) return [width, height]
    }
    const fallback = NAVIGATION_MARKER_SIZE * exportMarkerScale
    return [fallback, fallback]
  }
  let clusterStyleCache = new WeakMap<
    FeatureLike,
    { members: Feature<Point>[]; locations: EchoMapLocation[]; styles: Style[] }
  >()
  const labelStyleCache = new globalThis.Map<string, Style>()
  let routeTeleportIds = new Set<string>()
  let hasVisibleRoute = false
  let dimmedStyles = new WeakMap<Style, Style>()

  const echoLayer = new VectorLayer({
    source: clusters ?? echoSource,
    zIndex: 40,
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    style: clusters ? clusterStyle : pointStyle,
  })
  const backgroundEchoLayer = new VectorLayer({
    source: backgroundClusters ?? backgroundEchoSource,
    zIndex: 4.5,
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    style: backgroundClusters ? clusterStyle : pointStyle,
  })
  const navigationLayer = new VectorLayer({
    source: navigationSource,
    zIndex: 50,
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    style: (feature, resolution) => navigationStyle(feature, resolution, true),
  })
  const nonTeleportLayer = new VectorLayer({
    source: navigationSource,
    zIndex: 39,
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    style: (feature, resolution) => navigationStyle(feature, resolution, false),
  })
  const backgroundNavigationLayer = new VectorLayer({
    source: backgroundNavigationSource,
    zIndex: 4,
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    style: pointStyle,
  })
  const labelLayer = new VectorLayer({
    source: labelSource,
    declutter: true,
    zIndex: 3,
    style: pointStyle,
    updateWhileAnimating: true,
    updateWhileInteracting: true,
  })
  const layers = [
    labelLayer,
    echoLayer,
    navigationLayer,
    backgroundEchoLayer,
    backgroundNavigationLayer,
    nonTeleportLayer,
  ]
  const markerStyles = createPointMarkerStyles(redrawPointLayers, {
    ...options,
    pixelRatio: options.exportMode
      ? options.pixelRatio
      : 2 * Math.max(2, Math.ceil(options.pixelRatio ?? window.devicePixelRatio ?? 1)),
  })
  const zoomStyles = createMarkerZoomStyles()
  const resizedMarkers = new WeakSet()

  function resizeExportMarkers(styles: Style | Style[] | undefined, artworkWidth?: number): void {
    if (!options.exportMode) return
    for (const style of Array.isArray(styles) ? styles : styles ? [styles] : []) {
      const image = style.getImage()
      const width = image?.getSize()?.[0]
      // Set artwork width only after loading; OpenLayers' width callback also
      // runs on image errors, when its intrinsic size is still unavailable.
      if (!image || !width || resizedMarkers.has(image)) continue
      const [x = 1, y = 1] = artworkWidth
        ? [artworkWidth / width, artworkWidth / width]
        : image.getScaleArray()
      image.setScale([x * EXPORT_MARKER_SCALE, y * EXPORT_MARKER_SCALE])
      resizedMarkers.add(image)
    }
  }

  function redrawPointLayers(category: 'echo' | 'navigation'): void {
    if (category === 'echo') {
      echoLayer.changed()
      backgroundEchoLayer.changed()
    } else {
      dimmedStyles = new WeakMap()
      navigationLayer.changed()
      nonTeleportLayer.changed()
      backgroundNavigationLayer.changed()
    }
    options.onStyleChange?.()
  }

  function clusterStyle(feature: FeatureLike, resolution: number): Style | Style[] | undefined {
    const scale = gameScaleForResolution(resolution)
    const forced = options.exportMode || options.forceVisibleCategory?.() === 'echo'
    if (!forced && !isPointVisibleAtScale(MAP_POINT_DISPLAY_POLICIES.echo, scale)) {
      if (feature instanceof Feature && feature.get('locations')?.length)
        feature.set('locations', [], true)
      return undefined
    }
    const members = feature.get('features') as Feature<Point>[]
    const cached = clusterStyleCache.get(feature)
    if (cached?.members === members) {
      if (feature instanceof Feature && feature.get('locations') !== cached.locations)
        feature.set('locations', cached.locations, true)
      return options.exportMode ? cached.styles : zoomStyles(cached.styles, resolution)
    }
    const locations = members.flatMap((member) => {
      const point = member.get('mapPoint') as MapDisplayPoint
      return point.category === 'echo' && (forced || isMapPointVisibleAtScale(point, scale))
        ? [point.location]
        : []
    })
    if (feature instanceof Feature) feature.set('locations', locations, true)
    if (locations.length === 0) return undefined
    const pointStyles =
      locations.length === 1
        ? markerStyles.echo(locations[0] as EchoMapLocation)
        : markerStyles.echoCluster(locations, feature.get('clusterDiameter'))
    resizeExportMarkers(pointStyles)
    const { levelId } = locations[0]
    const styles =
      pointStyles && levelId !== null
        ? [
            ...pointStyles,
            ...floorBadges.forMarker(renderedMarkerSize(pointStyles), levelId !== selectedLevelId),
          ]
        : pointStyles
    if (styles) clusterStyleCache.set(feature, { members, locations, styles })
    return options.exportMode ? styles : zoomStyles(styles, resolution)
  }

  function pointFeature(point: MapDisplayPoint): Feature<Point> {
    return new Feature({
      geometry: new Point([point.location.coordinate.mapX, point.location.coordinate.mapY]),
      mapPoint: point,
    })
  }

  function pointStyle(feature: FeatureLike, resolution: number): Style | Style[] | undefined {
    const point = feature.get('mapPoint') as MapDisplayPoint
    const forced =
      point.category === options.forceVisibleCategory?.() ||
      (point.category === 'navigation' &&
        point.location.mode === 'fast-travel' &&
        routeTeleportIds.has(point.location.id))
    if (
      !options.exportMode &&
      !forced &&
      !isMapPointVisibleAtScale(point, gameScaleForResolution(resolution))
    )
      return undefined
    const styles = pointMarkerStyle(point)
    return options.exportMode ? styles : zoomStyles(styles, resolution)
  }

  function navigationStyle(
    feature: FeatureLike,
    resolution: number,
    teleport: boolean,
  ): Style | Style[] | undefined {
    const point = feature.get('mapPoint') as MapDisplayPoint
    if (point.category !== 'navigation' || (point.location.mode === 'fast-travel') !== teleport)
      return undefined
    return pointStyle(feature, resolution)
  }

  function setVisibleRoutes(routes: readonly RouteResult[]): void {
    const visible = routes.some(
      ({ points }) => points.length > 1 || points.some(({ teleportFrom }) => teleportFrom),
    )
    const ids = new Set(
      routes.flatMap(({ points }) =>
        points.flatMap(({ id, teleportFrom }) => (teleportFrom ? [id, teleportFrom.id] : [id])),
      ),
    )
    if (
      visible === hasVisibleRoute &&
      ids.size === routeTeleportIds.size &&
      [...ids].every((id) => routeTeleportIds.has(id))
    )
      return
    hasVisibleRoute = visible
    routeTeleportIds = ids
    navigationLayer.changed()
    backgroundNavigationLayer.changed()
  }

  function pointMarkerStyle(point: MapDisplayPoint): Style | Style[] | undefined {
    const style =
      point.category === 'echo'
        ? markerStyles.echo(point.location)
        : point.category === 'navigation'
          ? markerStyles.navigation(point.location)
          : labelStyle(point.location)
    const nonTeleport = point.category === 'navigation' && point.location.mode !== 'fast-travel'
    if (point.category === 'navigation' && Array.isArray(style)) {
      for (const markerStyle of style) markerStyle.setZIndex(nonTeleport ? NON_TELEPORT_Z_INDEX : 0)
    }
    const artworkWidth =
      point.category === 'navigation' && point.location.iconUrl
        ? point.location.kind === 'boss'
          ? PORTRAIT_MARKER_SIZES[4]
          : 36
        : undefined
    resizeExportMarkers(style, artworkWidth)
    const showFloorBadge =
      point.category !== 'region-name' &&
      point.location.levelId !== null &&
      (point.category !== 'navigation' || point.location.kind !== 'entrance')
    const styles =
      showFloorBadge && Array.isArray(style)
        ? [
            ...style,
            ...floorBadges.forMarker(
              renderedMarkerSize(style),
              selectedLevelId === null || point.location.levelId !== selectedLevelId,
              nonTeleport,
            ),
          ]
        : style
    if (point.category !== 'navigation' || !Array.isArray(styles)) return styles
    const height = point.location.gameCoordinate?.z ?? 0
    return styles.map((base) => {
      let byHeight = navigationHeightStyles.get(base)
      if (!byHeight) {
        byHeight = new Map()
        navigationHeightStyles.set(base, byHeight)
      }
      let elevated = byHeight.get(height)
      if (!elevated) {
        elevated = base.clone()
        byHeight.set(height, elevated)
      }
      // Share artwork so asynchronous image loading, grayscale and export sizing stay current.
      const image = base.getImage()
      const text = base.getText()
      if (image) elevated.setImage(image)
      if (text) elevated.setText(text)
      elevated.setZIndex(height * NAVIGATION_HEIGHT_Z_INDEX_STEP + (base.getZIndex() ?? 0))
      if (!hasVisibleRoute || nonTeleport || routeTeleportIds.has(point.location.id))
        return elevated
      let dimmed = dimmedStyles.get(elevated)
      if (!dimmed) {
        dimmed = elevated.clone()
        const dimmedImage = dimmed.getImage()
        if (dimmedImage) dimmedImage.setOpacity(dimmedImage.getOpacity() * UNUSED_TELEPORT_OPACITY)
        const dimmedText = dimmed.getText()
        for (const paint of [dimmedText?.getFill(), dimmedText?.getStroke()]) {
          const color = paint?.getColor()
          if (!paint || !color || (typeof color !== 'string' && !Array.isArray(color))) continue
          const [red = 0, green = 0, blue = 0, alpha = 1] = asArray(color)
          paint.setColor([red, green, blue, alpha * UNUSED_TELEPORT_OPACITY])
        }
        dimmedStyles.set(elevated, dimmed)
      }
      if (image) dimmed.getImage()?.setScale(image.getScale())
      return dimmed
    })
  }

  function labelStyle(label: RegionLabel): Style {
    const cached = labelStyleCache.get(label.id)
    if (cached) return cached
    const style = new Style({
      text: new Text({
        text: label.name,
        font:
          label.level === 1
            ? '900 20px "mc-gamefont", sans-serif'
            : label.level === 2
              ? '900 16px "mc-gamefont", sans-serif'
              : '900 13px "mc-gamefont", sans-serif',
        fill: new Fill({ color: '#ffffff' }),
      }),
    })
    labelStyleCache.set(label.id, style)
    return style
  }

  function update({ levelId, echoes, navigation, labels }: PointLayerUpdate) {
    selectedLevelId = levelId
    if (echoes) updateEchoes(echoes)
    if (navigation) updateNavigation(navigation)
    if (labels) {
      labelSource.clear(true)
      labelStyleCache.clear()
      labelSource.addFeatures(
        labels.map((location) => pointFeature({ category: 'region-name', location })),
      )
    }
  }

  function updateEchoes({
    locations,
    definitions,
    activeIds,
  }: NonNullable<PointLayerUpdate['echoes']>) {
    markerStyles.updateEchoes(definitions, activeIds)
    clusterStyleCache = new WeakMap()
    echoSource.clear(true)
    backgroundEchoSource.clear(true)

    // Independent sources prevent base and floor echoes at the same XY from clustering across the mask.
    const echoFeatures: Feature<Point>[] = []
    const backgroundEchoFeatures: Feature<Point>[] = []
    for (const location of locations) {
      const target =
        selectedLevelId === null || location.levelId !== null
          ? echoFeatures
          : backgroundEchoFeatures
      const feature = pointFeature({ category: 'echo', location })
      if (clusters && !location.settlement)
        feature.set('echoSize', markerStyles.echoSize(location), true)
      target.push(feature)
    }
    echoSource.addFeatures(echoFeatures)
    backgroundEchoSource.addFeatures(backgroundEchoFeatures)
  }

  function updateNavigation(navigationPoints: readonly NavigationPoint[]) {
    navigationHeightStyles = new WeakMap()
    dimmedStyles = new WeakMap()
    navigationSource.clear(true)
    backgroundNavigationSource.clear(true)
    const navigationFeatures: Feature<Point>[] = []
    const backgroundNavigationFeatures: Feature<Point>[] = []
    for (const location of navigationPoints) {
      const target =
        selectedLevelId === null || location.levelId !== null || location.mode === 'fast-travel'
          ? navigationFeatures
          : backgroundNavigationFeatures
      target.push(pointFeature({ category: 'navigation', location }))
    }
    navigationSource.addFeatures(navigationFeatures)
    backgroundNavigationSource.addFeatures(backgroundNavigationFeatures)
  }

  function dispose(): void {
    markerStyles.dispose()
    clusters?.setSource(null)
    clusters?.dispose()
    backgroundClusters?.setSource(null)
    backgroundClusters?.dispose()
    floorBadges.clear()
    labelStyleCache.clear()
    for (const source of [
      echoSource,
      navigationSource,
      labelSource,
      backgroundEchoSource,
      backgroundNavigationSource,
    ]) {
      source.clear(true)
      source.dispose()
    }
    for (const layer of layers) {
      layer.dispose()
    }
  }

  return {
    layers,
    update,
    dispose,
    setVisibleRoutes,
    ready: markerStyles.ready,
    styleFor: pointMarkerStyle,
    finishInteraction: (
      extent: Extent,
      resolution: number,
      projection: Projection,
      separatePoints = false,
    ) => {
      clusters?.finishInteraction(extent, resolution, projection, separatePoints)
      backgroundClusters?.finishInteraction(extent, resolution, projection, separatePoints)
    },
  }
}
