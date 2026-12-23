import { asArray } from 'ol/color.js'
import Fill from 'ol/style/Fill.js'
import RegularShape from 'ol/style/RegularShape.js'
import Stroke from 'ol/style/Stroke.js'
import Style from 'ol/style/Style.js'
import { NON_TELEPORT_BRIGHTNESS, NON_TELEPORT_OPACITY } from './point-marker-styles.ts'

const FLOOR_BADGE_GEOMETRY = {
  radius: 7,
  lowerOffsetY: -1.5,
  upperOffsetY: 1.6,
  upperScaleY: 0.7,
  diamond: { radius: 3, scaleX: 1.15, scaleY: 0.85, strokeWidth: 1.6 },
}

const FLOOR_BADGE_LAYOUT = {
  iconSize: 128,
  height: 46,
  bottom: 5,
  // Keep the horizontal center fixed as the hexagon grows.
  right: 19 - 4 * Math.sqrt(3),
}

const FLOOR_BADGE_COLORS = {
  active: { border: '#e8dd93', lower: '#b1a565', upper: '#fff' },
  otherFloor: { border: '#b8bdc4', lower: '#9aa1ab', upper: '#f4f6f8' },
}

export function createFloorBadgeStyles(nonTeleportZIndex: number) {
  const badge = FLOOR_BADGE_GEOMETRY
  const floorBadgeStyleCache = new Map<string, Style[]>()
  // The stem visible above the official badge belongs to its underlying marker, not to the badge itself.
  function floorBadgeStylesFor(
    markerSize: [number, number],
    otherFloor: boolean,
    nonTeleport = false,
  ): Style[] {
    const key = `${otherFloor}:${nonTeleport}:${markerSize.map((size) => size.toFixed(3)).join(':')}`
    const cached = floorBadgeStyleCache.get(key)
    if (cached) return cached
    const colors = otherFloor ? FLOOR_BADGE_COLORS.otherFloor : FLOOR_BADGE_COLORS.active
    const zIndex = nonTeleport ? nonTeleportZIndex : 0
    const dimmed = nonTeleport && otherFloor
    const badgeColor = (color: string): string => {
      if (!dimmed) return color
      const [red = 0, green = 0, blue = 0] = asArray(color)
      const gray = Math.round(
        (red * 0.2126 + green * 0.7152 + blue * 0.0722) * NON_TELEPORT_BRIGHTNESS,
      )
      return `rgb(${gray}, ${gray}, ${gray})`
    }
    const layoutScale = Math.min(...markerSize) / FLOOR_BADGE_LAYOUT.iconSize
    const badgeScale = (FLOOR_BADGE_LAYOUT.height * layoutScale) / (2 * badge.radius)
    const flatDistance = Math.sqrt(3) * badge.radius * badgeScale
    const scaledBadge = (x: number, y: number): [number, number] => [x * badgeScale, y * badgeScale]
    const x = markerSize[0] / 2 - FLOOR_BADGE_LAYOUT.right * layoutScale - flatDistance / 2
    const y = -(
      markerSize[1] / 2 -
      FLOOR_BADGE_LAYOUT.bottom * layoutScale -
      badge.radius * badgeScale
    )
    const styles = [
      // Layer translucent outlines to soften the shadow without per-point canvases.
      ...[
        { width: 4.5, color: 'rgba(0, 0, 0, 0.08)' },
        { width: 3, color: 'rgba(0, 0, 0, 0.12)' },
        { width: 1.5, color: 'rgba(0, 0, 0, 0.22)' },
      ].map(
        ({ width, color }) =>
          new Style({
            zIndex: zIndex + 0.5,
            image: new RegularShape({
              points: 6,
              radius: badge.radius,
              displacement: [x + 0.6 * badgeScale, y - badgeScale],
              scale: scaledBadge(1, 1),
              fill: new Fill({ color }),
              stroke: new Stroke({ color, width, lineJoin: 'round' }),
            }),
          }),
      ),
      new Style({
        zIndex: zIndex + 1,
        image: new RegularShape({
          points: 6,
          radius: badge.radius,
          displacement: [x, y],
          scale: scaledBadge(1, 1),
          fill: new Fill({ color: 'rgba(0, 0, 0, 0.72)' }),
          stroke: new Stroke({ color: badgeColor(colors.border), width: 1.5 }),
        }),
      }),
      new Style({
        zIndex: zIndex + 2,
        image: new RegularShape({
          points: 4,
          radius: badge.diamond.radius,
          displacement: [x, y + badge.lowerOffsetY * badgeScale],
          scale: scaledBadge(badge.diamond.scaleX, badge.diamond.scaleY),
          fill: new Fill({ color: badgeColor(colors.lower) }),
          stroke: new Stroke({
            color: badgeColor(colors.lower),
            width: badge.diamond.strokeWidth,
            lineJoin: 'miter',
          }),
        }),
      }),
      new Style({
        zIndex: zIndex + 3,
        image: new RegularShape({
          points: 4,
          radius: badge.diamond.radius,
          displacement: [x, y + badge.upperOffsetY * badgeScale],
          scale: scaledBadge(badge.diamond.scaleX, badge.upperScaleY),
          stroke: new Stroke({
            color: badgeColor(colors.upper),
            width: badge.diamond.strokeWidth,
            lineJoin: 'miter',
          }),
        }),
      }),
    ]
    if (dimmed) {
      for (const style of styles) style.getImage()?.setOpacity(NON_TELEPORT_OPACITY)
    }
    floorBadgeStyleCache.set(key, styles)
    return styles
  }

  return { forMarker: floorBadgeStylesFor, clear: () => floorBadgeStyleCache.clear() }
}
