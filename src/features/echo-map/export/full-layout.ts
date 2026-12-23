import {
  EXPORT_BANNER_HEIGHT,
  EXPORT_GAP,
  EXPORT_MARGIN,
  EXPORT_SIZE_ERROR,
  EXPORT_WIDTH,
  exportBannerId,
  type ExportBanner,
  type ExportCard,
} from './layout.ts'

export const JPEG_MAX_SIDE = 65535
const COLUMN_WIDTH = (EXPORT_WIDTH - EXPORT_MARGIN * 2 - EXPORT_GAP) / 2
const MAX_ASPECT = 16

export interface FullExportLayout {
  width: number
  height: number
  cards: ExportCard[]
  banners: ExportBanner[]
}

// Each strip has room for two ordinary crops or one wide crop. Continue down
// the strip before moving right, and repeat the area heading at each break.
function pack(cards: readonly ExportCard[], maxHeight: number, stripsPerImage: number) {
  const images: FullExportLayout[] = []
  let strip = 0
  let group: string | undefined
  let left = EXPORT_MARGIN
  let right = EXPORT_MARGIN
  let empty = true
  for (const card of cards) {
    const id = exportBannerId(card)
    const label = card.groupLabel || card.mapName
    const wide = card.width > COLUMN_WIDTH
    const header = label ? EXPORT_BANNER_HEIGHT + EXPORT_GAP : 0
    let top =
      group !== id && label
        ? (empty ? 0 : Math.max(left, right)) + header
        : wide
          ? Math.max(left, right)
          : Math.min(left, right)
    if (top + card.height + EXPORT_MARGIN > maxHeight) {
      if (empty) return []
      strip++
      empty = true
      group = undefined
      left = right = EXPORT_MARGIN
      top = header || EXPORT_MARGIN
      if (top + card.height + EXPORT_MARGIN > maxHeight) return []
    }
    const offset = (strip % stripsPerImage) * EXPORT_WIDTH
    if (empty && !offset) images.push({ width: 0, height: 0, cards: [], banners: [] })
    const image = images[images.length - 1]
    if (group !== id && label) {
      image.banners.push({
        routeGroupId: id,
        label,
        x: offset,
        y: top - header,
        width: EXPORT_WIDTH,
        height: EXPORT_BANNER_HEIGHT,
      })
      left = right = top
    }
    const useLeft = wide || left <= right
    const x = offset + EXPORT_MARGIN + (useLeft ? 0 : COLUMN_WIDTH + EXPORT_GAP)
    image.cards.push({ ...card, x, y: top })
    image.width = offset + EXPORT_WIDTH
    image.height = Math.max(image.height, top + card.height + EXPORT_MARGIN)
    const bottom = top + card.height + EXPORT_GAP
    if (useLeft) left = bottom
    if (!useLeft || wide) right = bottom
    group = id
    empty = false
  }
  return images
}

export function createFullExportLayouts(
  cards: readonly ExportCard[],
  {
    maxSide = JPEG_MAX_SIDE,
    maxPixels = maxSide * maxSide,
  }: { maxSide?: number; maxPixels?: number } = {},
): FullExportLayout[] {
  const side = Math.min(maxSide, JPEG_MAX_SIDE)
  if (!cards.length || cards.some((card) => card.width > EXPORT_WIDTH - EXPORT_MARGIN * 2))
    throw new Error(EXPORT_SIZE_ERROR)

  // Prefer a single image. The aspect target can add columns but never pages.
  let best: FullExportLayout[] = []
  let strips = 1
  let balanced = false
  for (let n = 1; n * EXPORT_WIDTH <= side && n <= cards.length; n++) {
    const width = n * EXPORT_WIDTH
    const height = Math.min(side, Math.floor(maxPixels / width))
    const layouts = pack(cards, height, n)
    if (!layouts.length) break
    if (best.length && layouts.length > best.length) continue
    const target = width * MAX_ASPECT
    const short = height <= target ? layouts : pack(cards, target, n)
    const fits = short.length === layouts.length
    if (layouts.length === best.length && (balanced || !fits)) continue
    best = fits ? short : layouts
    balanced = fits
    strips = n
    if (balanced && best.length === 1) break
  }
  if (!best.length) throw new Error(EXPORT_SIZE_ERROR)
  if (strips === 1 && best.length === 1) return best

  // Balance the strips across all files, including single-strip pages.
  let low = 0
  let high = Math.max(...best.map((image) => image.height))
  while (high - low > 1) {
    const mid = Math.floor((high + low) / 2)
    const attempt = pack(cards, mid, strips)
    if (attempt.length && attempt.length <= best.length) {
      best = attempt
      high = mid
    } else low = mid
  }
  return best
}

// Probe real layouts only. Once a split is necessary, narrow the pixel budget
// by bisection instead of trying every intermediate number of files.
export async function fitExportLayouts(
  cards: readonly ExportCard[],
  maxSide: number,
  supports: (width: number, height: number) => Promise<boolean>,
) {
  const minimumHeight = Math.max(
    ...cards.map(
      (card) =>
        card.height +
        EXPORT_MARGIN +
        (card.groupLabel || card.mapName ? EXPORT_BANNER_HEIGHT + EXPORT_GAP : EXPORT_MARGIN),
    ),
  )
  let low = minimumHeight * EXPORT_WIDTH - 1
  let high = maxSide * maxSide
  let budget = high
  let best: FullExportLayout[] | undefined
  while (low < high) {
    const layouts = createFullExportLayouts(cards, { maxSide, maxPixels: budget })
    if (best && layouts.length >= best.length) {
      if (budget === high) return best
      low = budget
    } else {
      const largest = layouts.reduce((a, b) => (a.width * a.height >= b.width * b.height ? a : b))
      if (await supports(largest.width, largest.height)) {
        if (layouts.length === 1 || budget === high) return layouts
        best = layouts
        low = budget
        budget = high
        continue
      }
      high = largest.width * largest.height - 1
    }
    budget = layouts.length === 1 ? high : Math.ceil((low + high) / 2)
  }
  if (!best) throw new Error(EXPORT_SIZE_ERROR)
  return best
}
