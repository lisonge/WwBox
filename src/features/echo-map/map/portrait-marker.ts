type PortraitMarkerShape = 'circle' | 'diamond'

export const PORTRAIT_MARKER_SIZES = { 1: 28, 3: 31, 4: 44 }

const MARKER_SIZE = PORTRAIT_MARKER_SIZES[4]
export const PORTRAIT_MARKER_CANVAS_SIZE = MARKER_SIZE + 2
const CANVAS_SIZE = PORTRAIT_MARKER_CANVAS_SIZE
const CENTER = CANVAS_SIZE / 2
const OUTER_BORDER = 1.5
const WHITE_BORDER = 2.5

export function portraitMarkerOutline(shape: PortraitMarkerShape, inset = 0): [number, number][] {
  if (shape === 'circle') {
    const radius = MARKER_SIZE / 2 - inset
    return Array.from({ length: 32 }, (_, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI) / 16
      return [CENTER + Math.cos(angle) * radius, CENTER + Math.sin(angle) * radius]
    })
  }
  const radius = MARKER_SIZE / 2 - inset * Math.SQRT2
  return [
    [CENTER, CENTER - radius],
    [CENTER + radius, CENTER],
    [CENTER, CENTER + radius],
    [CENTER - radius, CENTER],
  ]
}

function markerPath(shape: PortraitMarkerShape, inset: number): Path2D {
  const path = new Path2D()
  portraitMarkerOutline(shape, inset).forEach(([x, y], index) => {
    if (index === 0) path.moveTo(x, y)
    else path.lineTo(x, y)
  })
  path.closePath()
  return path
}

export function drawPortraitMarker(
  context: CanvasRenderingContext2D,
  shape: PortraitMarkerShape,
  portrait?: HTMLImageElement,
  drawComposition?: (
    context: CanvasRenderingContext2D,
    contentSize: number,
    center: number,
  ) => void,
): void {
  const whiteBorder = shape === 'circle' ? 1.5 : WHITE_BORDER
  const portraitInset = OUTER_BORDER + whiteBorder + 1
  context.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE)
  context.fillStyle = '#000'
  context.fill(markerPath(shape, 0))
  context.fillStyle = '#fff'
  context.fill(markerPath(shape, OUTER_BORDER))
  context.fillStyle = '#000'
  context.fill(markerPath(shape, OUTER_BORDER + whiteBorder))
  if (
    !drawComposition &&
    (!portrait || portrait.naturalWidth === 0 || portrait.naturalHeight === 0)
  ) {
    return
  }

  const contentSize = MARKER_SIZE - 2 * portraitInset * (shape === 'diamond' ? Math.SQRT2 : 1)
  context.save()
  context.clip(markerPath(shape, portraitInset))
  if (drawComposition) {
    drawComposition(context, contentSize, CENTER)
  } else if (portrait) {
    const scale = contentSize / Math.max(portrait.naturalWidth, portrait.naturalHeight)
    const width = portrait.naturalWidth * scale
    const height = portrait.naturalHeight * scale
    context.drawImage(portrait, CENTER - width / 2, CENTER - height / 2, width, height)
  }
  context.restore()
}
