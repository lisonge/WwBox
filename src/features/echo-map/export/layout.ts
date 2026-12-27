import { pointIndex } from '../domain/point-index.ts'
import type { GravityType, MapDataset, RoutePlanResult, RoutePoint } from '../domain/types.ts'
import { walkingSegments } from '../route/boundary-path.ts'

// Keep the map viewport independent of the output density.
const LAYOUT_WIDTH = 2000
const LAYOUT_RATIO = 5
const LAYOUT_MARGIN = 12
const LAYOUT_GAP = 12
const LAYOUT_BANNER_HEIGHT = 64
export const EXPORT_RATIO = 2.5
const OUTPUT_SCALE = EXPORT_RATIO / LAYOUT_RATIO
const outputPixel = (value: number) => Math.round(value * OUTPUT_SCALE)
export const EXPORT_WIDTH = outputPixel(LAYOUT_WIDTH)
export const EXPORT_MARGIN = outputPixel(LAYOUT_MARGIN)
export const EXPORT_GAP = outputPixel(LAYOUT_GAP)
export const EXPORT_BANNER_HEIGHT = outputPixel(LAYOUT_BANNER_HEIGHT)
export const EXPORT_SIZE_ERROR = 'Image exceeds canvas limits'
const FULL_WIDTH = LAYOUT_WIDTH - LAYOUT_MARGIN * 2
const HALF_WIDTH = (FULL_WIDTH - LAYOUT_GAP) / 2
// Export markers are smaller than the main map; retain room for their borders.
const MAP_PADDING = 22
const PLACE_NAME_SPACE = 28
const MAX_MAP_HEIGHT = 1800

export interface ExportNode {
  point: RoutePoint
  targetId: string | null
  teleportMarker?: [number, number]
}

export interface ExportCard {
  walkColor?: string
  exportAreaId?: string
  panels?: ExportCard[]
  number: number
  section: number
  part: number
  parts: number
  start: RoutePoint | null
  floorTransition: boolean
  routeGroupId: string
  groupNumber: number
  groupCount: number
  groupLabel: string
  mapName: string
  gravityType: GravityType
  stateId: number
  levelId: string | null
  nodes: ExportNode[]
  targetIds: string[]
  resolution: number
  center: [number, number]
  mapSize: [number, number]
  width: number
  mapHeight: number
  height: number
  x: number
  y: number
}

export interface ExportBanner {
  routeGroupId: string
  label: string
  x: number
  y: number
  width: number
  height: number
}

export function exportBannerId(card: ExportCard): string {
  return card.exportAreaId ?? card.routeGroupId
}

// Include the beacon in the crop and label layout without adding a walking leg.
export function* exportCoordinates(nodes: readonly ExportNode[]) {
  for (const { point, teleportMarker } of nodes) {
    if (teleportMarker) yield teleportMarker
    yield point.mapCoordinate
  }
}

function bounds(nodes: readonly ExportNode[]): [number, number, number, number] {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const [x, y] of exportCoordinates(nodes)) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return [minX, minY, maxX, maxY]
}

function fitCard(
  nodes: readonly ExportNode[],
  width: number,
  sharedResolution?: number,
): Pick<ExportCard, 'width' | 'height' | 'mapHeight' | 'mapSize' | 'center' | 'resolution'> {
  const [left, bottom, right, top] = bounds(nodes)
  const usableWidth = width / LAYOUT_RATIO - MAP_PADDING * 2
  const usableHeight = MAX_MAP_HEIGHT / LAYOUT_RATIO - MAP_PADDING * 2 - PLACE_NAME_SPACE
  const resolution =
    sharedResolution ??
    Math.max(
      0.75,
      Math.min(3, Math.max((right - left) / usableWidth, (top - bottom) / usableHeight)),
    )
  const mapHeight = Math.ceil(
    ((top - bottom) / resolution + MAP_PADDING * 2 + PLACE_NAME_SPACE) * LAYOUT_RATIO,
  )
  return {
    width,
    height: mapHeight,
    mapHeight,
    resolution,
    center: [(left + right) / 2, (bottom + top) / 2 + (PLACE_NAME_SPACE / 2) * resolution],
    mapSize: [Math.ceil(width / LAYOUT_RATIO), Math.ceil(mapHeight / LAYOUT_RATIO)],
  }
}

function intermediate(from: RoutePoint, to: RoutePoint, t: number): ExportNode {
  const interpolate = (a: number, b: number) => a + (b - a) * t
  return {
    targetId: null,
    point: {
      ...from,
      id: `crop:${from.id}:${to.id}:${t}`,
      cropHeights: from.cropHeights ?? to.cropHeights ?? [from.coordinate.z, to.coordinate.z],
      name: from.name,
      echoId: null,
      members: undefined,
      isTeleportArrival: undefined,
      coordinate: {
        x: interpolate(from.coordinate.x, to.coordinate.x),
        y: interpolate(from.coordinate.y, to.coordinate.y),
        z: interpolate(from.coordinate.z, to.coordinate.z),
      },
      mapCoordinate: [
        interpolate(from.mapCoordinate[0], to.mapCoordinate[0]),
        interpolate(from.mapCoordinate[1], to.mapCoordinate[1]),
      ],
    },
  }
}

export function createExportCards({ groups }: RoutePlanResult, dataset?: MapDataset): ExportCard[] {
  if (!groups.some(({ route }) => route.points.length > 0)) throw new Error('Missing route')
  const index = dataset && pointIndex(dataset)
  function startNode(point: RoutePoint): ExportNode {
    const marker = point.isTeleportArrival && index?.get(point.id)?.coordinate
    return {
      point,
      targetId: null,
      teleportMarker: marker ? [marker.mapX, marker.mapY] : undefined,
    }
  }
  const sections: {
    walkColor?: string
    exportAreaId?: string
    routeSection: number
    nodes: ExportNode[]
    start: RoutePoint | null
    floorTransition: boolean
    stateId: number
    levelId: string | null
    routeGroupId: string
    groupNumber: number
    groupLabel: string
    mapName: string
    gravityType: GravityType
  }[] = []
  let routeSection = 0
  for (const [groupIndex, group] of groups.entries()) {
    let previous: RoutePoint | undefined
    for (const [pointIndex, point] of group.route.points.entries()) {
      const floorTransition = Boolean(
        previous && (previous.levelId !== point.levelId || previous.stateId !== point.stateId),
      )
      const previousSection = sections.at(-1)
      if (point.teleportFrom || floorTransition || previousSection?.routeGroupId !== group.id) {
        routeSection += 1
        sections.push({
          walkColor: point.walkColor,
          exportAreaId: group.exportAreaId,
          routeSection,
          nodes: point.teleportFrom ? [startNode(point.teleportFrom)] : [],
          start: point.teleportFrom ?? null,
          floorTransition: floorTransition && !point.teleportFrom,
          stateId: point.stateId,
          levelId:
            point.connector && point.teleportFrom ? point.teleportFrom.levelId : point.levelId,
          routeGroupId: group.id,
          groupNumber: groupIndex + 1,
          groupLabel: group.label,
          mapName: group.mapName,
          gravityType: group.gravityType,
        })
      }
      const from = point.teleportFrom ?? previous
      const walking = from ? walkingSegments(from, point, Boolean(point.teleportFrom)) : []
      if (walking.length > 1) {
        for (const [index, segment] of walking.entries()) {
          const start = segment[0]
          const end = segment[1]
          const section = sections.at(-1)
          if (!start || !end || !section) continue
          const named = (endpoint: RoutePoint): RoutePoint => ({
            ...endpoint,
            name: `${pointIndex + 1} · ${endpoint.name}`,
          })
          if (index > 0)
            sections.push({
              ...section,
              nodes: [{ point: named(start), targetId: null }],
              start: named(start),
              floorTransition: !!point.connector,
              levelId: start.levelId,
            })
          if (index < walking.length - 1)
            sections.at(-1)?.nodes.push({ point: named(end), targetId: null })
        }
      }
      sections.at(-1)?.nodes.push({ point, targetId: point.id })
      previous = point
    }
  }
  const rawCards: ExportCard[] = []
  for (const section of sections) {
    const [minX, minY, maxX, maxY] = bounds(section.nodes)
    const wide =
      maxX - minX > (HALF_WIDTH / LAYOUT_RATIO - MAP_PADDING * 2) * 3 &&
      maxX - minX > (maxY - minY) * 2.2
    const width = wide ? FULL_WIDTH : HALF_WIDTH
    const usableWidth = width / LAYOUT_RATIO - MAP_PADDING * 2
    const usableHeight = MAX_MAP_HEIGHT / LAYOUT_RATIO - MAP_PADDING * 2 - PLACE_NAME_SPACE
    const resolution = Math.max(
      0.75,
      Math.min(3, Math.max((maxX - minX) / usableWidth, (maxY - minY) / usableHeight)),
    )
    const maxWidth = usableWidth * resolution
    const maxHeight = usableHeight * resolution
    function* denseNodes(): Generator<ExportNode> {
      let last: RoutePoint | undefined
      for (const node of section.nodes) {
        if (last) {
          const steps = Math.ceil(
            Math.max(
              Math.abs(last.mapCoordinate[0] - node.point.mapCoordinate[0]) / maxWidth,
              Math.abs(last.mapCoordinate[1] - node.point.mapCoordinate[1]) / maxHeight,
            ) / 0.65,
          )
          if (!Number.isFinite(steps)) throw new Error(EXPORT_SIZE_ERROR)
          for (let step = 1; step < steps; step += 1)
            yield intermediate(last, node.point, step / steps)
        }
        yield node
        last = node.point
      }
    }
    const chunks: ExportNode[][] = []
    let chunk: ExportNode[] = []
    for (const node of denseNodes()) {
      const candidate = [...chunk, node]
      const [left, bottom, right, top] = bounds(candidate)
      if (
        chunk.length > 1 &&
        (right - left > maxWidth ||
          top - bottom > maxHeight ||
          candidate.filter(({ targetId }) => targetId).length > 12)
      ) {
        chunks.push(chunk)
        const last = chunk.at(-1)
        const before = chunk.at(-2)
        // Repeat the end of the previous edge and its landmark on the next card.
        chunk =
          before && last
            ? [intermediate(before.point, last.point, 0.85), { point: last.point, targetId: null }]
            : []
      }
      chunk.push(node)
    }
    if (chunk.length) chunks.push(chunk)
    for (const [index, nodes] of chunks.entries()) {
      const [left, , right] = bounds(nodes)
      // Section geometry determines continuity; each finished crop only needs
      // two columns if its own route cannot fit one at the maximum resolution.
      const cardWidth =
        right - left > (HALF_WIDTH / LAYOUT_RATIO - MAP_PADDING * 2) * 3 ? FULL_WIDTH : HALF_WIDTH
      rawCards.push({
        walkColor: section.walkColor,
        number: rawCards.length + 1,
        section: section.routeSection,
        part: index + 1,
        parts: chunks.length,
        start: section.start,
        floorTransition: section.floorTransition,
        exportAreaId: section.exportAreaId,
        routeGroupId: section.routeGroupId,
        groupNumber: section.groupNumber,
        groupCount: groups.length,
        groupLabel: section.groupLabel,
        mapName: section.mapName,
        gravityType: section.gravityType,
        stateId: section.stateId,
        levelId: section.levelId,
        nodes,
        targetIds: nodes.flatMap(({ targetId }) => (targetId ? [targetId] : [])),
        ...fitCard(nodes, cardWidth),
        x: LAYOUT_MARGIN,
        y: 0,
      })
    }
  }
  // Join only matching boundary endpoints, never ordinary crop continuations,
  // new beacons or scene changes. Keep each local map in its own viewport.
  const cards: ExportCard[] = []
  const panelGap = 120
  for (const card of rawCards) {
    const previous = cards.at(-1)
    const exit = previous?.nodes.at(-1)?.point.id
    const arrival = card.nodes[0]?.point.id
    if (
      previous &&
      previous.section === card.section &&
      exit?.startsWith('boundary:') &&
      exit.endsWith(':out') &&
      arrival === `${exit.slice(0, -4)}:in` &&
      previous.targetIds.length + card.targetIds.length <= 12
    ) {
      const sources = [...(previous.panels ?? [previous]), card]
      const width = Math.max(...sources.map((panel) => panel.width))
      const resolution = Math.max(...sources.map((panel) => fitCard(panel.nodes, width).resolution))
      let y = 0
      const panels = sources.map((panel) => {
        const fitted = {
          ...panel,
          panels: undefined,
          ...fitCard(panel.nodes, width, resolution),
          x: 0,
          y,
        }
        y += fitted.height + panelGap
        return fitted
      })
      const height = y - panelGap
      if (height <= 3800) {
        cards[cards.length - 1] = {
          ...previous,
          panels,
          nodes: panels.flatMap((panel) => panel.nodes),
          targetIds: panels.flatMap((panel) => panel.targetIds),
          width,
          height,
          mapHeight: height,
          resolution,
          mapSize: [Math.ceil(width / LAYOUT_RATIO), Math.ceil(height / LAYOUT_RATIO)],
        }
        continue
      }
    }
    cards.push(card)
  }
  const sectionCounts = new Map<number, number>()
  const sectionParts = new Map<number, number>()
  for (const card of cards)
    sectionCounts.set(card.section, (sectionCounts.get(card.section) ?? 0) + 1)
  for (const [index, card] of cards.entries()) {
    card.number = index + 1
    card.part = (sectionParts.get(card.section) ?? 0) + 1
    card.parts = sectionCounts.get(card.section) ?? 1
    sectionParts.set(card.section, card.part)
    for (const panel of card.panels ?? []) {
      panel.number = card.number
      panel.part = card.part
      panel.parts = card.parts
    }
  }
  if (cards.length === 1 && !cards[0].panels) {
    Object.assign(cards[0], fitCard(cards[0].nodes, FULL_WIDTH))
  }
  for (const card of cards) {
    for (const panel of card.panels ?? []) {
      panel.width = outputPixel(panel.width)
      panel.height = outputPixel(panel.y + panel.height) - outputPixel(panel.y)
      panel.mapHeight = panel.height
      panel.y = outputPixel(panel.y)
    }
    card.width = outputPixel(card.width)
    card.height = outputPixel(card.height)
    card.mapHeight = card.height
  }
  return cards
}
