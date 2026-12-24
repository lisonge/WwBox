import overrides from '#root/data/echo-map/supplemental/map-tile-overrides.json' with { type: 'json' }

export const mapTileOverrides: Record<string, { url: string; source: string }> = overrides
