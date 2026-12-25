import type Style from 'ol/style/Style.js'
import { mapZoomForResolution } from './map-scale.ts'

// Marker scale at zoom 0, -1, -2, -3 and -4. Keep distant beacons readable beyond -4.
const overviewScales = [1, 0.75, 0.55, 0.45, 0.4]

export function markerZoomScale(resolution: number): number {
  const zoom = mapZoomForResolution(resolution)
  if (!Number.isFinite(zoom)) return 1
  if (zoom >= 0) return Math.min(2, 2 ** (zoom / 2))

  const index = Math.floor(-zoom)
  const last = overviewScales.length - 1
  if (index >= last) return overviewScales[last]
  const start = overviewScales[index]
  return start + (overviewScales[index + 1] - start) * (-zoom - index)
}

export function createMarkerZoomStyles() {
  const cache = new WeakMap<Style, { image: ReturnType<Style['getImage']>; style: Style }>()
  return (styles: Style | Style[] | undefined, resolution: number): Style | Style[] | undefined => {
    const factor = markerZoomScale(resolution)
    if (!styles || factor === 1) return styles
    function zoom(base: Style): Style {
      const image = base.getImage()
      if (!image) return base
      let entry = cache.get(base)
      if (!entry || entry.image !== image) {
        entry = { image, style: base.clone() }
        cache.set(base, entry)
      }
      const result = entry.style
      const scaled = result.getImage()
      const [x = 1, y = 1] = image.getScaleArray()
      const [dx = 0, dy = 0] = image.getDisplacement()
      scaled?.setScale([x * factor, y * factor])
      scaled?.setDisplacement([dx * factor, dy * factor])
      scaled?.setOpacity(image.getOpacity())
      result.setZIndex(base.getZIndex())
      const text = base.getText()
      const scaledText = result.getText()
      if (text && scaledText) {
        scaledText.setOffsetX(text.getOffsetX() * factor)
        scaledText.setOffsetY(text.getOffsetY() * factor)
      }
      return result
    }
    return Array.isArray(styles) ? styles.map(zoom) : zoom(styles)
  }
}
