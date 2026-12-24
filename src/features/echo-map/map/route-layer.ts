import Feature from 'ol/Feature.js'
import Point from 'ol/geom/Point.js'
import MultiLineString from 'ol/geom/MultiLineString.js'
import { buffer } from 'ol/extent.js'
import VectorLayer from 'ol/layer/Vector.js'
import VectorSource from 'ol/source/Vector.js'
import Icon from 'ol/style/Icon.js'
import { apply } from 'ol/transform.js'
import type RenderEvent from 'ol/render/Event.js'
import { mapFeaturePointIds } from './point-layers.ts'
import { portraitMarkerOutline, PORTRAIT_MARKER_CANVAS_SIZE } from './portrait-marker.ts'
import { createIconOutlineCache } from './icon-outline.ts'
import type { MapDisplayPoint, RouteResult } from '../domain/types.ts'
import { buildRouteLegs, hitTestRoute } from '../route/route-legs.ts'
import { routeCrossings } from '../route/route-crossings.ts'

const ICON_GAP = 4
const LINE_WIDTH = 2
const ROUTE_OPACITY = 0.95
const ROUTE_COLOR = '#65f1c2'
const BOUNDARY_COLOR = '#c49bff'
const ROUTE_OUTLINE_COLOR = '#07110f'
const ROUTE_OUTLINE_WIDTH = 1
const ARROW_LENGTH = 9
const ARROW_HALF_WIDTH = 5
const ARROW_SPACING = 80
const MIN_ARROW_LEG_LENGTH = 24
const MIN_ROUTE_SCALE = 0.4
const TELEPORT_ARRIVAL_RADIUS = 5
const TELEPORT_LINK_COLOR = '#ffd07b'
const MIN_TELEPORT_LINK_GAP = 10
type Pixel = [number, number]
interface VisibleIcon {
  center: Pixel
  outline: Pixel[]
  diamond: boolean
}

function corners(icon: VisibleIcon | undefined, fallback: Pixel): Pixel[] {
  if (!icon) return [fallback]
  return icon.diamond ? icon.outline : [icon.center]
}

function boundaryPoint(icon: VisibleIcon | undefined, from: Pixel, towards: Pixel): Pixel {
  if (!icon || icon.diamond) return from
  const dx = towards[0] - from[0]
  const dy = towards[1] - from[1]
  let nearest = Number.POSITIVE_INFINITY
  for (const [index, left] of icon.outline.entries()) {
    const right = icon.outline[(index + 1) % icon.outline.length]
    if (!right) continue
    const ex = right[0] - left[0]
    const ey = right[1] - left[1]
    const denominator = dx * ey - dy * ex
    if (Math.abs(denominator) < 1e-9) continue
    const x = left[0] - from[0]
    const y = left[1] - from[1]
    const alongRay = (x * ey - y * ex) / denominator
    const alongEdge = (x * dy - y * dx) / denominator
    if (alongRay >= 0 && alongEdge >= -1e-9 && alongEdge <= 1 + 1e-9)
      nearest = Math.min(nearest, alongRay)
  }
  return Number.isFinite(nearest) ? [from[0] + dx * nearest, from[1] + dy * nearest] : from
}

function linkEndpoints(
  from: Pixel,
  to: Pixel,
  fromIcon?: VisibleIcon,
  toIcon?: VisibleIcon,
  lineWidth = LINE_WIDTH,
): [Pixel, Pixel] | null {
  if (fromIcon && fromIcon === toIcon) return null
  let start = from
  let end = to
  let shortest = Number.POSITIVE_INFINITY
  for (const left of corners(fromIcon, from)) {
    for (const right of corners(toIcon, to)) {
      const distance = Math.hypot(right[0] - left[0], right[1] - left[1])
      if (distance < shortest) {
        shortest = distance
        start = left
        end = right
      }
    }
  }
  const fromBoundary = boundaryPoint(fromIcon, start, end)
  const toBoundary = boundaryPoint(toIcon, end, start)
  // Overlapping outlines must not create a backwards segment between their edges.
  if (
    (toBoundary[0] - fromBoundary[0]) * (end[0] - start[0]) +
      (toBoundary[1] - fromBoundary[1]) * (end[1] - start[1]) <=
    0
  )
    return null
  start = fromBoundary
  end = toBoundary
  shortest = Math.hypot(end[0] - start[0], end[1] - start[1])
  const startGap = fromIcon ? ICON_GAP + lineWidth / 2 : 0
  const endGap = toIcon ? ICON_GAP + lineWidth / 2 : 0
  if (shortest <= startGap + endGap) return null
  const dx = (end[0] - start[0]) / shortest
  const dy = (end[1] - start[1]) / shortest
  return [
    [start[0] + dx * startGap, start[1] + dy * startGap],
    [end[0] - dx * endGap, end[1] - dy * endGap],
  ]
}

// Measure obstructions along the straight link. A quadratic's sideways displacement
// at fraction t is 2t(1-t) times its control point offset.
function teleportControlPoint(marker: VisibleIcon, arrival: Pixel, icons: VisibleIcon[]): Pixel {
  const [x, y] = marker.center
  const dx = arrival[0] - x
  const dy = arrival[1] - y
  const length = Math.hypot(dx, dy)
  const nx = -dy / length
  const ny = dx / length
  const limit = Math.min(72, length * 0.8)
  const offsets = [0, 0.5, -0.5, 1, -1].map((factor) => factor * limit)
  const penalties = offsets.map(() => 0)
  for (const icon of icons) {
    if (icon === marker) continue
    const u = icon.center[0] - x
    const v = icon.center[1] - y
    const t = (u * dx + v * dy) / (length * length)
    if (t <= 0 || t >= 1) continue
    const distance = u * nx + v * ny
    const radius =
      icon.outline.reduce(
        (r, [a, b]) => Math.max(r, Math.hypot(a - icon.center[0], b - icon.center[1])),
        0,
      ) +
      ICON_GAP +
      2
    for (const [i, offset] of offsets.entries()) {
      const clearance = Math.abs(distance - 2 * t * (1 - t) * offset)
      penalties[i] += Math.max(0, radius - clearance)
    }
  }
  const bend = offsets[penalties.indexOf(Math.min(...penalties))]
  return [x + dx / 2 + nx * bend, y + dy / 2 + ny * bend]
}

function directionArrows(
  [from, to]: [Pixel, Pixel],
  viewportSize: number[],
  scale: number,
): [Pixel, Pixel, Pixel][] {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1])
  if (length < MIN_ARROW_LEG_LENGTH * scale) return []
  const arrowLength = ARROW_LENGTH * scale
  const arrowHalfWidth = ARROW_HALF_WIDTH * scale
  const dx = (to[0] - from[0]) / length
  const dy = (to[1] - from[1]) / length
  const count = Math.max(1, Math.floor(length / ARROW_SPACING))
  const spacing = length / (count + 1)
  // Restrict the repeated arrows to the viewport without shifting their positions on pan.
  let visibleStart = 0
  let visibleEnd = length
  for (const [origin, direction, size] of [
    [from[0], dx, viewportSize[0]],
    [from[1], dy, viewportSize[1]],
  ]) {
    if (origin === undefined || direction === undefined || size === undefined) continue
    if (Math.abs(direction) < 1e-9) {
      if (origin < -arrowLength || origin > size + arrowLength) return []
    } else {
      const first = (-arrowLength - origin) / direction
      const last = (size + arrowLength - origin) / direction
      visibleStart = Math.max(visibleStart, Math.min(first, last))
      visibleEnd = Math.min(visibleEnd, Math.max(first, last))
    }
  }
  const arrows: [Pixel, Pixel, Pixel][] = []
  for (
    let index = Math.max(1, Math.ceil(visibleStart / spacing));
    index <= Math.min(count, Math.floor(visibleEnd / spacing));
    index += 1
  ) {
    const x = from[0] + dx * spacing * index
    const y = from[1] + dy * spacing * index
    const tailX = x - (dx * arrowLength) / 2
    const tailY = y - (dy * arrowLength) / 2
    arrows.push([
      [tailX - dy * arrowHalfWidth, tailY + dx * arrowHalfWidth],
      [x + (dx * arrowLength) / 2, y + (dy * arrowLength) / 2],
      [tailX + dy * arrowHalfWidth, tailY - dx * arrowHalfWidth],
    ])
  }
  return arrows
}

export function createRouteLayer(pointLayers: readonly VectorLayer[] = []) {
  const routeSource = new VectorSource()
  const outlineCache = createIconOutlineCache()
  // Keep masking on its own canvas so it cannot erase the map or point layers.
  const layer = new VectorLayer({
    source: routeSource,
    style: null,
    zIndex: 60,
    className: 'route-lines',
    updateWhileAnimating: true,
    updateWhileInteracting: true,
  })
  let geometry = buildRouteLegs([])
  let crossings = routeCrossings(geometry.legs)

  function renderRoute({ context, frameState, inversePixelTransform }: RenderEvent): void {
    if (
      !context ||
      !('clearRect' in context) ||
      !frameState?.extent ||
      !inversePixelTransform ||
      routeSource.isEmpty()
    )
      return
    const resolution = frameState.viewState.resolution
    // Use map units per CSS pixel so scaling is continuous and shared by all
    // maps and exports, independent of their URL zoom and device pixel ratio.
    const scale = Math.max(MIN_ROUTE_SCALE, Math.min(1, 1 / Math.sqrt(resolution)))
    const lineWidth = LINE_WIDTH * scale
    const outlineWidth = Math.max(1, ROUTE_OUTLINE_WIDTH * scale)
    const { legs, boundaryLegs, teleportArrivals } = geometry
    const extent = buffer(frameState.extent, 64 * resolution)
    const icons: VisibleIcon[] = []
    const iconsByPoint = new Map<string, VisibleIcon>()
    const coordinateTransform = frameState.coordinateToPixelTransform
    function pixel(coordinate: number[]): Pixel {
      const [x = 0, y = 0] = apply(coordinateTransform, coordinate)
      return [x, y]
    }
    for (const pointLayer of pointLayers) {
      if (!pointLayer.getVisible() || pointLayer.getOpacity() === 0) continue
      for (const feature of pointLayer.getSource()?.getFeaturesInExtent(extent) ?? []) {
        const styleFunction = feature.getStyleFunction() ?? pointLayer.getStyleFunction()
        const result = styleFunction?.(feature, resolution)
        const styles = Array.isArray(result) ? result : result ? [result] : []
        for (const style of styles) {
          const geometry = style.getGeometryFunction()(feature)
          const icon = style.getImage()
          if (!(geometry instanceof Point) || !icon || icon.getOpacity() === 0) continue
          const size = icon.getSize()
          const anchor = icon.getAnchor()
          if (!size || !anchor) continue
          const [width = 0, height = 0] = size
          const [anchorX = 0, anchorY = 0] = anchor
          const [scaleX = 1, scaleY = 1] = icon.getScaleArray()
          const [x, y] = pixel(geometry.getCoordinates())
          const point = feature.get('mapPoint') as MapDisplayPoint | undefined
          const locations = feature.get('locations')
          const shape =
            point?.category === 'echo'
              ? 'diamond'
              : Array.isArray(locations)
                ? locations.length > 1
                  ? 'circle'
                  : 'diamond'
                : null
          const sourceOutline: Pixel[] = shape
            ? portraitMarkerOutline(shape).map(([x, y]) => [
                (x / PORTRAIT_MARKER_CANVAS_SIZE) * width,
                (y / PORTRAIT_MARKER_CANVAS_SIZE) * height,
              ])
            : ((icon instanceof Icon ? outlineCache.get(icon) : null) ?? [
                [0, 0],
                [width, 0],
                [width, height],
                [0, height],
              ])
          const outline: Pixel[] = sourceOutline.map(([offsetX, offsetY]) => [
            x + (offsetX - anchorX) * scaleX,
            y + (offsetY - anchorY) * scaleY,
          ])
          const visibleIcon: VisibleIcon = {
            // A convex combination stays inside even when the artwork is off-center.
            center:
              shape === 'circle'
                ? [x + (width / 2 - anchorX) * scaleX, y + (height / 2 - anchorY) * scaleY]
                : [
                    outline.reduce((sum, [x]) => sum + x, 0) / outline.length,
                    outline.reduce((sum, [, y]) => sum + y, 0) / outline.length,
                  ],
            outline,
            diamond: shape === 'diamond',
          }
          icons.push(visibleIcon)
          // Floor badges follow the artwork and must not replace the marker as a link anchor.
          if (style === styles[0]) {
            for (const id of mapFeaturePointIds(feature) ?? []) iconsByPoint.set(id, visibleIcon)
          }
        }
      }
    }
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = inversePixelTransform
    context.save()
    context.setTransform(a, b, c, d, e, f)
    context.globalAlpha = 1
    context.globalCompositeOperation = 'source-over'
    context.lineCap = 'round'
    context.lineJoin = 'round'
    const strokeRoute = (color = ROUTE_COLOR, weight = 1): void => {
      context.strokeStyle = ROUTE_OUTLINE_COLOR
      context.lineWidth = (lineWidth + outlineWidth * 2) * weight
      context.stroke()
      context.strokeStyle = color
      context.lineWidth = lineWidth * weight
      context.stroke()
    }
    // Boundary jumps are visual links only; render them below walking legs.
    for (const { from, to } of boundaryLegs) {
      const start = pixel([...from.mapCoordinate])
      const end = pixel([...to.mapCoordinate])
      const dx = end[0] - start[0],
        dy = end[1] - start[1]
      const length = Math.hypot(dx, dy)
      if (length === 0) continue
      const x = (start[0] + end[0]) / 2,
        y = (start[1] + end[1]) / 2
      context.globalAlpha = 0.55
      context.strokeStyle = BOUNDARY_COLOR
      context.lineWidth = 1.5 * scale
      context.setLineDash([1 * scale, 7 * scale])
      context.beginPath()
      context.moveTo(...start)
      context.lineTo(...end)
      context.stroke()
      context.setLineDash([])
      context.globalAlpha = 0.85
      const ux = dx / length,
        uy = dy / length
      context.beginPath()
      context.moveTo(x - (ux * 5 + uy * 5) * scale, y + (-uy * 5 + ux * 5) * scale)
      context.lineTo(x + ux * 5 * scale, y + uy * 5 * scale)
      context.lineTo(x + (-ux * 5 + uy * 5) * scale, y - (uy * 5 + ux * 5) * scale)
      context.stroke()
    }
    context.globalAlpha = 1
    const linkedArrivals = new Map<string, Pixel>()
    const arrivalRadius = TELEPORT_ARRIVAL_RADIUS * scale
    context.beginPath()
    for (const arrival of teleportArrivals) {
      if (!arrival.isTeleportArrival) continue
      const marker = iconsByPoint.get(arrival.id)
      if (!marker) continue
      const end = pixel([...arrival.mapCoordinate])
      const endpoints = linkEndpoints(marker.center, end, marker, undefined, lineWidth)
      if (!endpoints) continue
      const [x, y] = endpoints[0]
      if (Math.hypot(end[0] - x, end[1] - y) < arrivalRadius + MIN_TELEPORT_LINK_GAP) continue
      const control = teleportControlPoint(marker, end, icons)
      context.moveTo(...marker.center)
      context.quadraticCurveTo(...control, ...end)
      linkedArrivals.set(arrival.id, end)
    }
    if (linkedArrivals.size) {
      context.setLineDash([3 * scale, 5 * scale])
      strokeRoute(TELEPORT_LINK_COLOR, 0.5)
    }
    context.setLineDash([9 * scale, 7 * scale])
    context.beginPath()
    const arrows: [Pixel, Pixel, Pixel][] = []
    const bridges: [Pixel, Pixel][] = []
    const drawFlight = (endpoints: [Pixel, Pixel]) => {
      context.moveTo(...endpoints[0])
      context.lineTo(...endpoints[1])
      arrows.push(...directionArrows(endpoints, frameState.size, scale))
    }
    for (const leg of legs) {
      const { from, to } = leg
      const endpoints = linkEndpoints(
        pixel([...from.mapCoordinate]),
        pixel([...to.mapCoordinate]),
        from.isTeleportArrival ? undefined : iconsByPoint.get(from.id),
        iconsByPoint.get(to.id),
        lineWidth,
      )
      if (!endpoints) continue
      const hits = crossings.get(leg)
      if (!hits) {
        drawFlight(endpoints)
        continue
      }
      // Measure from the clipped icon edge. Leave a gap below and cover
      // any dash break above so the continuous flight is unambiguous.
      const [[x, y], [endX, endY]] = endpoints
      const length = Math.hypot(endX - x, endY - y)
      const dx = (endX - x) / length,
        dy = (endY - y) / length
      const at = (d: number): Pixel => [x + dx * d, y + dy * d]
      const radius = 11 * scale + outlineWidth
      const gaps: number[] = []
      for (const hit of hits) {
        const [cx, cy] = pixel([...hit.coordinate])
        const d = (cx - x) * dx + (cy - y) * dy
        if (d <= 0 || d >= length) continue
        if (hit.over) bridges.push([at(Math.max(0, d - radius)), at(Math.min(length, d + radius))])
        else gaps.push(d)
      }
      let start = 0
      for (const d of gaps.sort((a, b) => a - b)) {
        if (d - radius > start) drawFlight([at(start), at(d - radius)])
        start = d + radius
      }
      if (start < length) drawFlight([at(start), endpoints[1]])
    }
    strokeRoute()
    context.setLineDash([])
    context.beginPath()
    for (const [start, end] of bridges) {
      context.moveTo(...start)
      context.lineTo(...end)
    }
    for (const [left, tip, right] of arrows) {
      context.moveTo(...left)
      context.lineTo(...tip)
      context.lineTo(...right)
    }
    if (arrows.length || bridges.length) strokeRoute()
    const arrivalLineWidth = Math.max(1.5, 2 * scale)
    const drawArrival = ([x, y]: Pixel, color: string) => {
      context.beginPath()
      context.arc(x, y, arrivalRadius, 0, Math.PI * 2)
      context.fillStyle = ROUTE_OUTLINE_COLOR
      context.fill()
      context.strokeStyle = ROUTE_OUTLINE_COLOR
      context.lineWidth = arrivalLineWidth + outlineWidth * 2
      context.stroke()
      context.strokeStyle = color
      context.lineWidth = arrivalLineWidth
      context.stroke()
    }
    for (const arrival of teleportArrivals) {
      if (linkedArrivals.has(arrival.id)) continue
      drawArrival(
        pixel([...arrival.mapCoordinate]),
        arrival.endpoint?.kind === 'boundary' ? BOUNDARY_COLOR : ROUTE_COLOR,
      )
    }
    // Clip against visible outlines, including unrelated icons crossed by a leg.
    context.globalAlpha = 1
    context.globalCompositeOperation = 'destination-out'
    context.fillStyle = '#000'
    context.lineWidth = ICON_GAP * 2
    for (const icon of icons) {
      context.beginPath()
      icon.outline.forEach(([x, y], index) => {
        if (index === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      })
      context.closePath()
      context.fill()
      context.stroke()
    }
    // A distant arrival can land directly on top of an unrelated marker.
    context.globalCompositeOperation = 'source-over'
    for (const [x, y] of linkedArrivals.values()) {
      drawArrival([x, y], ROUTE_COLOR)
      context.beginPath()
      context.arc(x, y, arrivalRadius * 0.4, 0, Math.PI * 2)
      context.fillStyle = TELEPORT_LINK_COLOR
      context.fill()
    }
    // Fade the isolated route canvas once, after drawing and icon masking, so
    // arrows, dashes and crossing legs keep the same opacity where they overlap.
    context.resetTransform()
    context.globalCompositeOperation = 'destination-in'
    context.globalAlpha = ROUTE_OPACITY
    context.fillRect(0, 0, context.canvas.width, context.canvas.height)
    context.restore()
  }

  layer.on('postrender', renderRoute)

  function update(value: RouteResult | RouteResult[] | null): void {
    routeSource.clear(true)
    geometry = buildRouteLegs(Array.isArray(value) ? value : value ? [value] : [])
    crossings = routeCrossings(geometry.legs)
    if (!geometry.legs.length) return
    const segments = geometry.legs.map(({ from, to }) => [from.mapCoordinate, to.mapCoordinate])
    routeSource.addFeature(new Feature({ geometry: new MultiLineString(segments) }))
  }

  function hitTest(coordinate: number[], resolution: number, hitTolerance?: number) {
    return hitTestRoute(geometry, coordinate, resolution, hitTolerance)
  }

  function dispose(): void {
    layer.un('postrender', renderRoute)
    outlineCache.dispose()
    routeSource.clear(true)
    routeSource.dispose()
    layer.dispose()
  }

  return { layer, update, hitTest, dispose }
}
