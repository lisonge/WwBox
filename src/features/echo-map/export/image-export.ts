import { abortable, createRouteExportRenderer, type RouteExportSnapshot } from './render-map.ts'
import { createExportCards, EXPORT_SIZE_ERROR, type ExportCard } from './layout.ts'
import { encodeJpeg } from './jpeg-encoder.ts'
import { fitExportLayouts, JPEG_MAX_SIDE } from './full-layout.ts'
import { createRegionalExportPlan } from './region-groups.ts'

export interface RouteExportProgress {
  completed: number
  total: number
  stage: 'layout' | 'rendering' | 'finishing'
}
function drawingCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    canvas.width = canvas.height = 0
    throw new Error('Canvas unavailable')
  }
  // JPEG has no alpha channel; keep map gaps on the same opaque background.
  context.fillStyle = '#0b1714'
  context.fillRect(0, 0, width, height)
  return { canvas, context }
}

function drawBanners(
  context: CanvasRenderingContext2D,
  banners: readonly { label: string; x: number; y: number; width: number; height: number }[],
): void {
  if (!banners.length) return
  context.save()
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = '600 22px "mc-gamefont", sans-serif'
  for (const banner of banners) {
    const y = banner.y
    context.fillStyle = '#163e2e'
    context.fillRect(banner.x, y, banner.width, banner.height)
    context.fillStyle = '#65f1c2'
    context.fillRect(banner.x, y + banner.height - 2, banner.width, 2)
    context.fillStyle = '#e7f1ec'
    context.fillText(
      banner.label,
      banner.x + banner.width / 2,
      y + banner.height / 2,
      banner.width - 32,
    )
  }
  context.restore()
}

async function jpegCanvasSideLimit(signal: AbortSignal): Promise<number> {
  async function supported(side: number): Promise<boolean> {
    for (const [width, height] of [
      [1, side],
      [side, 1],
    ]) {
      signal.throwIfAborted()
      let drawing: ReturnType<typeof drawingCanvas> | null = null
      try {
        drawing = drawingCanvas(width ?? 1, height ?? 1)
        await abortable(encodeJpeg(drawing.canvas), signal)
      } catch {
        signal.throwIfAborted()
        return false
      } finally {
        if (drawing) drawing.canvas.width = drawing.canvas.height = 0
      }
    }
    return true
  }
  // A one-pixel strip tests each axis without allocating a giant image.
  if (await supported(JPEG_MAX_SIDE)) return JPEG_MAX_SIDE
  let low = 1,
    high = JPEG_MAX_SIDE
  if (!(await supported(low))) throw new Error(EXPORT_SIZE_ERROR)
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (await supported(middle)) low = middle
    else high = middle
  }
  return low
}

async function prepareRouteLayouts(cards: ExportCard[], signal: AbortSignal) {
  const maxSide = await jpegCanvasSideLimit(signal)
  return fitExportLayouts(cards, maxSide, async (width, height) => {
    signal.throwIfAborted()
    let drawing: ReturnType<typeof drawingCanvas> | undefined
    try {
      drawing = drawingCanvas(width, height)
      await abortable(encodeJpeg(drawing.canvas), signal)
      return true
    } catch {
      signal.throwIfAborted()
      return false
    } finally {
      if (drawing) drawing.canvas.width = drawing.canvas.height = 0
    }
  })
}
export async function exportRouteImages(
  snapshot: RouteExportSnapshot,
  signal: AbortSignal,
  onProgress: (progress: RouteExportProgress) => void,
): Promise<Blob[]> {
  signal.throwIfAborted()
  const regionalPlan = createRegionalExportPlan(snapshot.routePlan, snapshot.dataset)
  const cards = createExportCards(regionalPlan, snapshot.dataset)
  const total = cards.length
  let completed = 0
  onProgress({ completed, total, stage: 'layout' })
  const layouts = await prepareRouteLayouts(cards, signal)
  const images: Blob[] = []
  const renderer = createRouteExportRenderer({ ...snapshot, routePlan: regionalPlan })
  try {
    await abortable(document.fonts.load('600 22px "mc-gamefont"'), signal)
    await abortable(document.fonts.ready, signal)
    for (const layout of layouts) {
      signal.throwIfAborted()
      const output = drawingCanvas(layout.width, layout.height)
      try {
        drawBanners(output.context, layout.banners)
        for (const card of layout.cards) {
          signal.throwIfAborted()
          onProgress({ completed, total, stage: 'rendering' })
          const image = await renderer.render(card, signal)
          try {
            output.context.drawImage(image, card.x, card.y)
          } finally {
            image.width = image.height = 0
          }
          completed++
        }
        onProgress({ completed, total, stage: 'finishing' })
        images.push(await abortable(encodeJpeg(output.canvas), signal))
      } finally {
        output.canvas.width = output.canvas.height = 0
      }
    }
    return images
  } finally {
    renderer.dispose()
  }
}
