import View from 'ol/View.js'
import type Map from 'ol/Map.js'
import type Projection from 'ol/proj/Projection.js'
import { buffer, createOrUpdateFromCoordinate, getCenter, isEmpty } from 'ol/extent.js'
import type { Extent } from 'ol/extent.js'
import { MAIN_MAP_STATE_ID } from '../domain/point-region.ts'
import { MAP_TILE_SIZE } from '../domain/projection.ts'
import type { MapStateDefinition } from '../domain/types.ts'
import type { MapViewportState } from '../domain/session.ts'
import { mapResolutionForZoom, mapZoomForResolution } from './map-scale.ts'
import { fitMapPadding, type MapPadding } from './viewport-padding.ts'

interface MapViewportOptions {
  getMap: () => Pick<Map, 'getView' | 'setView' | 'getSize'> | null
  getPadding: () => MapPadding
  getSavedViewport: () => MapViewportState | null
  onViewportChanged: (viewport: MapViewportState | null) => void
}

// OpenLayers continues to constrain resolutions; its public zoom conversion uses our fixed scale.
class MapView extends View {
  override getZoomForResolution(resolution: number): number {
    return mapZoomForResolution(resolution)
  }

  override getResolutionForZoom(zoom: number): number {
    return mapResolutionForZoom(zoom)
  }
}

export function createMapView(
  state: MapStateDefinition,
  projection: Projection,
  requestedResolution = 0,
): View {
  const size = Math.max(
    state.tileExtent.extent[2] - state.tileExtent.extent[0],
    state.tileExtent.extent[3] - state.tileExtent.extent[1],
  )
  return new MapView({
    projection,
    enableRotation: false,
    center: getCenter(state.tileExtent.extent),
    extent: state.tileExtent.extent,
    resolution: mapResolutionForZoom(-2),
    minResolution: mapResolutionForZoom(3),
    // A smaller destination map must still accept the zoom carried over from the previous map.
    maxResolution: Math.max(
      requestedResolution,
      mapResolutionForZoom(Math.min(-2, Math.floor(mapZoomForResolution(size / 48)))),
    ),
    constrainOnlyCenter: true,
  })
}

function matchesViewport(viewport: MapViewportState, reference: MapViewportState | null): boolean {
  return (
    reference !== null &&
    Math.abs(viewport.center[0] - reference.center[0]) < 0.01 &&
    Math.abs(viewport.center[1] - reference.center[1]) < 0.01 &&
    Math.abs(viewport.zoom - reference.zoom) < 0.0001
  )
}

export function createMapViewport(options: MapViewportOptions) {
  let defaultViewport: MapViewportState | null = null
  let pendingInitialState: MapStateDefinition | null = null
  let initialSavedViewport: MapViewportState | null = null
  let pendingFloorExtent: Extent | null = null

  function current(): MapViewportState | null {
    const view = options.getMap()?.getView()
    const center = view?.getCenter()
    const zoom = view?.getZoom()
    const x = center?.[0]
    const y = center?.[1]
    if (x === undefined || y === undefined || zoom === undefined) return null
    // Keep the full canvas center for restoring the view, but resolve regions in the unobscured area.
    const [top, right, bottom, left] = options.getPadding()
    const scale = mapResolutionForZoom(zoom) / 2
    return {
      center: [x, y],
      visibleCenter: [x + (left - right) * scale, y + (bottom - top) * scale],
      zoom,
    }
  }

  function publish(preserve = false): void {
    if (pendingInitialState) return
    if (preserve) defaultViewport = null
    const viewport = current()
    if (viewport) {
      options.onViewportChanged(matchesViewport(viewport, defaultViewport) ? null : viewport)
    }
  }

  function configureBaseView(
    state: MapStateDefinition,
    projection: Projection,
    resolution?: number,
  ): void {
    const map = options.getMap()
    if (!map) {
      return
    }
    initialSavedViewport = options.getSavedViewport()
    pendingInitialState = state
    pendingFloorExtent = null
    defaultViewport = null
    map.setView(createMapView(state, projection, resolution))
    initializeViewport()
  }

  // A hidden/zero-sized target is fitted once when it first becomes measurable.
  function initializeViewport(): void {
    const map = options.getMap()
    const state = pendingInitialState
    const [width = 0, height = 0] = map?.getSize() ?? []
    if (!map || !state || width <= 0 || height <= 0) return
    const view = map.getView()
    const { extent } = state.tileExtent
    const initialExtent =
      state.id === MAIN_MAP_STATE_ID
        ? buffer(createOrUpdateFromCoordinate(getCenter(extent)), 2 * MAP_TILE_SIZE)
        : extent
    view.fit(initialExtent, {
      size: [width, height],
      padding: fitMapPadding(width, height, options.getPadding()),
    })
    defaultViewport = current()
    pendingInitialState = null
    const saved = initialSavedViewport
    initialSavedViewport = null
    if (
      saved &&
      saved.center.every(Number.isFinite) &&
      Number.isFinite(mapResolutionForZoom(saved.zoom))
    ) {
      view.setCenter(saved.center)
      view.setZoom(saved.zoom)
    }
    const floorExtent = pendingFloorExtent
    pendingFloorExtent = null
    if (floorExtent) restoreFloorViewport(floorExtent)
  }

  // Fit a floor when the user selects it from the navigation menu.
  function restoreFloorViewport(extent: Extent | null): void {
    const map = options.getMap()
    if (!map || !extent || isEmpty(extent) || options.getSavedViewport() !== null) {
      return
    }
    if (pendingInitialState) {
      pendingFloorExtent = [...extent]
      return
    }
    const [width = 0, height = 0] = map.getSize() ?? []
    if (width <= 0 || height <= 0) {
      return
    }
    map.getView().fit(extent, {
      padding: fitMapPadding(width, height, options.getPadding()),
      minResolution: 0.5,
    })
    publish()
  }

  function containsCoordinate(coordinate: [number, number]): boolean {
    const map = options.getMap()
    const [width = 0, height = 0] = map?.getSize() ?? []
    if (!map || width <= 0 || height <= 0 || !coordinate.every(Number.isFinite)) return false
    const view = map.getView()
    const resolution = view.getResolution()
    if (!resolution || view.getAnimating() || view.getInteracting()) return false
    const [minX, minY, maxX, maxY] = view.calculateExtent([width, height])
    if (minX === undefined || minY === undefined || maxX === undefined || maxY === undefined)
      return false
    const [top, right, bottom, left] = fitMapPadding(width, height, options.getPadding())
    const horizontalMargin = (width - left - right) * 0.25
    const verticalMargin = (height - top - bottom) * 0.25
    return (
      coordinate[0] > minX + (left + horizontalMargin) * resolution &&
      coordinate[0] < maxX - (right + horizontalMargin) * resolution &&
      coordinate[1] > minY + (bottom + verticalMargin) * resolution &&
      coordinate[1] < maxY - (top + verticalMargin) * resolution
    )
  }

  function locate(center: [number, number], resolution?: number): boolean {
    const map = options.getMap()
    const [width = 0, height = 0] = map?.getSize() ?? []
    if (!map || width <= 0 || height <= 0 || !center.every(Number.isFinite)) return false
    const [top, right, bottom, left] = fitMapPadding(width, height, options.getPadding())
    const view = map.getView()
    view.cancelAnimations()
    if (resolution !== undefined) view.setResolution(resolution)
    view.centerOn(
      center,
      [width, height],
      [(left + width - right) / 2, (top + height - bottom) / 2],
    )
    publish()
    return containsCoordinate(center)
  }

  return {
    configureBaseView,
    initializeViewport,
    restoreFloorViewport,
    publish,
    locate,
    containsCoordinate,
  }
}
