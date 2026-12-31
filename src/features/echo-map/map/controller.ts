import { shallow } from 'zustand/vanilla/shallow'
import Map from 'ol/Map.js'
import View from 'ol/View.js'
import Projection from 'ol/proj/Projection.js'
import { defaults } from 'ol/interaction/defaults.js'
import { createOfficialBaseLayers } from './official-base-layers.ts'
import { createPointLayers, mapFeaturesPointIds } from './point-layers.ts'
import { createFloorLayers } from './floor-layers.ts'
import { createRouteLayer } from './route-layer.ts'
import { mapToGameCoordinate } from '../domain/projection.ts'
import { createMapViewport } from './viewport.ts'
import { fitMapPadding, panelInsets } from './viewport-padding.ts'
import { visibleRoutes } from '../domain/map-controls.ts'
import { pointIndex } from '../domain/point-index.ts'
import { selectMapState, pointLayerUpdate } from './sync.ts'
import type { useExplorer } from '#src/stores/echo-map/explorer.ts'
import 'ol/ol.css'
import { canvasScale } from '../domain/session.ts'
import { createFloorCoverage, floorGroupsInViewport } from '../domain/floor-coverage.ts'

interface MapControllerOptions {
  target: HTMLElement
  anchor: HTMLElement
  store: Pick<typeof useExplorer, 'getState' | 'subscribe'>
  panelRect: () => DOMRect | undefined
  updateXY: (xy: [number, number]) => void
  report: (failed: boolean) => void
  showGroups: (ids: string[]) => void
}
export function createMapController({
  target,
  anchor,
  store,
  panelRect,
  updateXY,
  report,
  showGroups,
}: MapControllerOptions) {
  const get = store.getState
  let coverage = createFloorCoverage(null)
  let request: AbortController | undefined
  const projection = new Projection({ code: 'KURO:CRS-SIMPLE', units: 'pixels' })
  const base = createOfficialBaseLayers(report)
  const floors = createFloorLayers(projection, {
    dimBase: true,
    onError: (id) => get().floorFailed(id),
  })
  const points = createPointLayers(
    () => map.getView().getAnimating() || map.getView().getInteracting(),
  )
  const routes = createRouteLayer(points.layers)
  const map: Map = new Map({
    target,
    controls: [],
    interactions: defaults({ pinchRotate: false, altShiftDragRotate: false }),
    layers: [...points.layers, routes.layer],
    view: new View({ projection, enableRotation: false, center: [0, 0], resolution: 4 }),
  })
  function padding(): [number, number, number, number] {
    const [w, h] = map.getSize() ?? [0, 0]
    const ratio = get().scale / 100
    const { right, bottom } = panelInsets(w * ratio, get().panel ? panelRect() : undefined)
    return fitMapPadding(w, h, [
      64 / ratio,
      (right + 46) / ratio,
      (bottom + 65) / ratio,
      56 / ratio,
    ])
  }
  const viewport = createMapViewport({
    getMap: () => map,
    getPadding: padding,
    getSavedViewport: () => get().viewport,
    onViewportChanged: (viewport) => get().session({ viewport }),
  })
  const coords = (c: number[]): [number, number] => {
    const [x, y] = mapToGameCoordinate(c[0], c[1])
    return [Math.round(x), Math.round(y)]
  }
  function refreshGroups() {
    const view = map.getView()
    showGroups(floorGroupsInViewport(coverage, view.calculateExtent(map.getSize())))
  }
  map.on('movestart', () => {
    if (get().selected.length || get().leg) get().select([])
  })
  map.on('moveend', () => {
    const v = map.getView(),
      r = v.getResolution()
    if (!r) return
    const extent = v.calculateExtent(map.getSize())
    points.finishInteraction(extent, r, projection, r <= v.getMinResolution() * 1.000001)
    floors.updateViewport(extent)
    refreshGroups()
    viewport.publish()
    if (v.getCenter()) updateXY(coords(v.getCenter()!))
  })
  map.on('pointermove', (e) => {
    if (!e.dragging) updateXY(coords(e.coordinate))
  })
  let clickPixel: number[] = []
  function moveAnchor(pixel: number[]) {
    const ratio = get().scale / 100
    anchor.style.left = pixel[0] * ratio + 'px'
    anchor.style.top = pixel[1] * ratio + 'px'
  }
  map.on('singleclick', (e) => {
    const ids = mapFeaturesPointIds(map.getFeaturesAtPixel(e.pixel, { hitTolerance: 6 }))
    clickPixel = e.pixel
    moveAnchor(clickPixel)
    const xy = coords(e.coordinate)
    updateXY(xy)
    get().select(
      ids,
      ids.length ? null : routes.hitTest(e.coordinate, map.getView().getResolution()!),
    )
  })
  const resize = new ResizeObserver(() => {
    map.updateSize()
    viewport.initializeViewport()
    refreshGroups()
  })
  resize.observe(target)
  type State = ReturnType<typeof selectMapState>
  async function prepareFloor(
    pending: NonNullable<State['floorRequest']>,
    handle: AbortController,
  ) {
    const s = get(),
      d = s.base!
    try {
      await floors.prepare(
        d.states.find((m) => m.id === s.stateId)!,
        d.source,
        pending.id,
        () => map.getView().calculateExtent(map.getSize()),
        handle.signal,
      )
      if (!handle.signal.aborted) s.finishFloor(pending, true)
    } catch {
      if (!handle.signal.aborted) s.finishFloor(pending, false)
    }
  }
  function sync(s: State, prev?: State) {
    if (!s.base) return
    const dataset = s.base
    if (s.selected.length && (s.selected !== prev?.selected || s.candidate !== prev?.candidate)) {
      const id = s.candidate ?? (s.selected.length === 1 ? s.selected[0] : null)
      const point = id && s.data && pointIndex(s.data).get(id)
      moveAnchor(
        point
          ? map.getPixelFromCoordinate([point.coordinate.mapX, point.coordinate.mapY])
          : clickPixel,
      )
    }
    const state = dataset.states.find((x) => x.id === s.stateId)!
    const changed = prev?.stateId !== s.stateId
    const focus = s.focus !== prev?.focus ? s.focus : null
    // Capture the live resolution before a map switch replaces the view.
    const resolution =
      focus?.resolution ?? (focus && changed ? map.getView().getResolution() : undefined)
    const tilesChanged =
      changed || prev?.base?.source !== dataset.source || prev?.gravity !== s.gravity
    const context = tilesChanged || s.levelId !== prev?.levelId
    if (tilesChanged) base.update(map, state, dataset.source, s.gravity)
    if (changed) {
      viewport.configureBaseView(state, projection, resolution)
      updateXY(coords(map.getView().getCenter()!))
    }
    if (changed || prev?.data !== s.data) {
      coverage = createFloorCoverage(s.data?.states.find((m) => m.id === s.stateId) ?? null)
      refreshGroups()
    }
    const retry =
      prev?.floorRequest?.status === 'loading' &&
      s.floorRequest === null &&
      prev.floorRequest.id === s.levelId
    if (s.floorRequest !== prev?.floorRequest || context) {
      request?.abort()
      if (s.floorRequest?.status === 'loading')
        void prepareFloor(s.floorRequest, (request = new AbortController()))
      else if (!context && !retry) floors.cancelPreparation()
    }
    if (context || retry) {
      floors.update(map, state, dataset.source, s.levelId)
      floors.updateViewport(map.getView().calculateExtent(map.getSize()))
      if (changed && s.levelId) viewport.restoreFloorViewport(floors.getExtent())
    }
    const update = pointLayerUpdate(s, prev)
    if (update) points.update(update)
    if (context || s.plan !== prev?.plan || s.hideOtherFloorEchoes !== prev?.hideOtherFloorEchoes) {
      const displayed = visibleRoutes(s.plan, s)
      points.setVisibleRoutes(displayed)
      routes.update(displayed)
    }
    if (focus) viewport.locate(focus.center, resolution)
  }
  sync(selectMapState(get()))
  const unsubscribe = store.subscribe(selectMapState, sync, { equalityFn: shallow })
  return {
    scale(value: number) {
      viewport.publish(true)
      get().session({ scale: canvasScale(value) })
    },
    retry: () => base.retry(),
    dispose() {
      request?.abort()
      unsubscribe()
      resize.disconnect()
      map.setTarget(undefined)
      floors.dispose()
      routes.dispose()
      points.dispose()
      base.dispose()
      map.dispose()
    },
  }
}
