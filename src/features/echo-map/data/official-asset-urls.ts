import overrides from '#root/data/echo-map/supplemental/map-tile-overrides.json' with { type: 'json' }
export const mapTileOverrides: Record<string, { url: string; source: string }> = overrides
const originals = new Set(Object.values(overrides).map((entry) => entry.url))
const TILE_ROOT = 'https://web-static.kurobbs.com/mcmap/tiles'

export function officialTileUrl(resourceHash: string, stateId: number, tileId: string): string {
  if (tileId.startsWith(stateId + '_') && mapTileOverrides[tileId])
    return mapTileOverrides[tileId].url
  return `${TILE_ROOT}/${resourceHash}/${stateId}/${tileId}.png`
}

export function officialFloorTileUrl(
  resourceHash: string,
  stateId: number,
  tilePath: string,
): string {
  return `${TILE_ROOT}/${resourceHash}/${stateId}${tilePath}`
}

export function tilePreviewUrl(url: string, width: number): string {
  if (originals.has(url)) return url
  return `${url}?x-oss-process=image/format,webp/resize,w_${width},h_${width}`
}
