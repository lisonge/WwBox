import { z } from 'zod'
import { echoCosts } from './types.ts'
import type { RefinementCtx } from 'zod'
import type { MapDataset } from './types.ts'
const finiteNumber = z.number().finite()
const nullableString = z.string().nullable().default(null)
export const gravityTypeSchema = z.union([z.literal(1), z.literal(2)])

export const gameIconUrlSchema = z
  .string()
  .regex(/^https:\/\/prod-alicdn-community\.kurobbs\.com\/forum\/[\w-]+\.png$/u)
export const mapTileUrlSchema = z
  .string()
  .regex(/^https:\/\/prod-alicdn-community\.kurobbs\.com\/forum\/[\w-]+\.webp$/u)
export const gameCoordinateSchema = z.object({
  x: finiteNumber,
  y: finiteNumber,
  z: finiteNumber,
})

const officialCoordinateSchema = z.object({
  rawX: finiteNumber,
  rawY: finiteNumber,
  mapX: finiteNumber,
  mapY: finiteNumber,
})

const mapLocationBaseShape = {
  id: z.string().min(1),
  stateId: z.number().int(),
  countryId: z.number().int().nullable().default(null),
  coordinate: officialCoordinateSchema,
}

export const regionLabelSchema = z
  .object({
    ...mapLocationBaseShape,
    textId: z.string().min(1),
    name: z.string().min(1),
    countryId: z.number().int(),
    level: z.number().int().positive(),
    coordinate: officialCoordinateSchema.strict(),
  })
  .strict()

const pointBaseShape = {
  gravityType: gravityTypeSchema.nullable().default(null),
  ...mapLocationBaseShape,
  typeName: z.string(),
  iconUrl: z.union([z.literal(''), gameIconUrlSchema]),

  levelId: nullableString,
  gameCoordinate: gameCoordinateSchema,
}

const sonataEchoIdsSchema = z
  .array(z.string().min(1))
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Duplicate Echo in Sonata' })

const gameCatalogueShape = {
  sonatas: z
    .array(
      z.object({
        id: z.string().regex(/^[1-9]\d*$/u),
        name: z.string().min(1),
        iconUrl: gameIconUrlSchema,
        textId: z.string().min(1),
        sourceUrl: z.url(),
        c1EchoIds: sonataEchoIdsSchema,
        c3EchoIds: sonataEchoIdsSchema,
        c4EchoIds: sonataEchoIdsSchema,
      }),
    )
    .min(1),
  echoes: z
    .array(
      z.object({
        id: z.string().regex(/^[1-9]\d*$/u),
        name: z.string().min(1),
        iconUrl: gameIconUrlSchema,
        sonataIds: z.tuple([z.string().min(1)]).rest(z.string().min(1)),
        cost: z.literal(echoCosts),
        parentId: z.string().min(1).optional(),
        textId: z.string().min(1),
        sourceUrl: z.url(),
      }),
    )
    .min(1),
}

function validateSonataEchoIds(
  { sonatas, echoes }: Pick<MapDataset, 'sonatas' | 'echoes'>,
  context: RefinementCtx,
): void {
  const echoById = new Map(echoes.map((echo) => [echo.id, echo]))
  const sonataById = new Map(sonatas.map((sonata) => [sonata.id, sonata]))
  sonatas.forEach((sonata, index) => {
    for (const [field, cost] of [
      ['c1EchoIds', 1],
      ['c3EchoIds', 3],
      ['c4EchoIds', 4],
    ] as const) {
      sonata[field].forEach((echoId, memberIndex) => {
        const echo = echoById.get(echoId)
        if (!echo || echo.cost !== cost || !echo.sonataIds.includes(sonata.id)) {
          context.addIssue({
            code: 'custom',
            path: ['sonatas', index, field, memberIndex],
            message: `${sonata.name}  in ${field} references invalid Echo or cost ${echoId}`,
          })
        }
      })
    }
  })
  echoes.forEach((echo, index) => {
    if (echo.parentId && !echoById.has(echo.parentId))
      context.addIssue({
        code: 'custom',
        path: ['echoes', index, 'parentId'],
        message: 'Unknown parent Echo',
      })
    for (const sonataId of echo.sonataIds) {
      const sonata = sonataById.get(sonataId)
      const field = `c${echo.cost}EchoIds` as const
      if (!sonata || !sonata[field].includes(echo.id)) {
        context.addIssue({
          code: 'custom',
          path: ['echoes', index, 'sonataIds'],
          message: `${echo.name} references Sonata ${sonataId} missing or ${field} omits this Echo`,
        })
      }
    }
  })
}

const navigationRegionIdsSchema = z
  .array(z.string().min(1))
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Duplicate map destination' })

function validateMapNavigation(
  dataset: Pick<MapDataset, 'mapNavigation' | 'regionLabels' | 'states'>,
  context: RefinementCtx,
): void {
  const regionById = new Map(dataset.regionLabels.map((region) => [region.id, region]))
  const states = new Set(dataset.states.map(({ id }) => id))
  const countries = new Set<number>()
  dataset.mapNavigation.forEach((country, index) => {
    const issue = (message: string) =>
      context.addIssue({ code: 'custom', path: ['mapNavigation', index], message })
    if (countries.has(country.id)) issue('Duplicate country ID')
    countries.add(country.id)
    const regionIds = new Set(country.regionIds)
    for (const id of regionIds) {
      const region = regionById.get(id)
      if (
        !region ||
        region.level !== 2 ||
        region.countryId !== country.id ||
        !states.has(region.stateId)
      )
        issue(`Invalid map destination: ${id}`)
    }
    const groupIds = new Set<string>()
    const groupedRegionIds = new Set<string>()
    for (const group of country.groups) {
      if (groupIds.has(group.id)) issue('Duplicate map group ID')
      groupIds.add(group.id)
      for (const id of group.regionIds) {
        if (!regionIds.has(id) || groupedRegionIds.has(id))
          issue(`Unknown or duplicate destination: ${id}`)
        groupedRegionIds.add(id)
      }
    }
    if (country.groups.length && groupedRegionIds.size !== regionIds.size)
      issue('Missing country destination')
  })
}

function validateMapGravity(
  dataset: Pick<MapDataset, 'states' | 'echoLocations' | 'navigationPoints'>,
  context: RefinementCtx,
): void {
  dataset.states.forEach((state, index) => {
    const tiles = new Set(state.tileIds)
    state.gravityTiles.forEach((path, tileIndex) => {
      if (!tiles.has(`${state.id}_${path.slice(3, -4)}`))
        context.addIssue({
          code: 'custom',
          path: ['states', index, 'gravityTiles', tileIndex],
          message: 'Gravity tile outside map grid',
        })
    })
  })
  for (const key of ['echoLocations', 'navigationPoints'] as const) {
    dataset[key].forEach((point, index) => {
      if (
        point.gravityType === 2 &&
        !dataset.states.some((state) => state.id === point.stateId && state.gravityTiles.length > 0)
      )
        context.addIssue({
          code: 'custom',
          path: [key, index, 'gravityType'],
          message: 'Missing reverse gravity layer',
        })
    })
  }
}

export const floorCoverageTileSchema = z
  .object({
    tile: z.string().regex(/^-?\d+_-?\d+\.png$/u),
    size: z.number().int().positive().max(1024),
    runs: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().positive()])),
  })
  .superRefine(({ size, runs }, context) => {
    let previousEnd = -1
    for (const [index, [start, end]] of runs.entries()) {
      if (start <= previousEnd || start >= end || end > size * size) {
        context.addIssue({
          code: 'custom',
          path: ['runs', index],
          message: 'Invalid coverage intervals',
        })
      }
      previousEnd = end
    }
  })

const mapDatasetObjectSchema = z.object({
  version: z.literal(3),
  source: z.object({
    generatedAt: z.string(),
    gameFetchedAt: z.string(),
    gameRevision: z.string(),
    textureRevision: z.string(),
    mapFetchedAt: z.string(),
    mapResourceHash: z.string().min(1),
    tileUrls: z.record(z.string(), mapTileUrlSchema),
    tileWidth: z.number().int().positive(),
    coordinateRate: z.number().positive(),
    coordinateScaleBase: z.number().positive(),
    sourceUrls: z.object({
      officialMap: z.string(),
    }),
  }),
  ...gameCatalogueShape,
  states: z
    .array(
      z.object({
        id: z.number().int(),
        name: z.string().min(1),
        tileIds: z.array(z.string()),
        gravityTiles: z
          .array(z.string().regex(/^\/2\/-?\d+_-?\d+\.png$/u))
          .default([])
          .refine((tiles) => new Set(tiles).size === tiles.length, {
            message: 'Duplicate reverse gravity tile',
          }),
        tileExtent: z.object({
          minTileX: z.number().int(),
          minTileY: z.number().int(),
          maxTileX: z.number().int(),
          maxTileY: z.number().int(),
          extent: z.tuple([finiteNumber, finiteNumber, finiteNumber, finiteNumber]),
        }),
        layeredMaps: z.array(
          z
            .object({
              id: z.string(),
              name: z.string(),
              coverage: z.array(floorCoverageTileSchema).default([]),
              floors: z.array(
                z.object({
                  id: z.string(),
                  name: z.string(),
                  layeredMapId: z.string(),
                  tiles: z.array(z.string()),
                }),
              ),
            })
            .superRefine((group, context) => {
              const tiles = new Set(
                group.floors.flatMap(({ tiles }) => tiles.map((tile) => tile.split('/').at(-1))),
              )
              const covered = new Set<string>()
              for (const [index, entry] of group.coverage.entries()) {
                if (!tiles.has(entry.tile) || covered.has(entry.tile))
                  context.addIssue({
                    code: 'custom',
                    path: ['coverage', index],
                    message: 'Unknown or duplicate floor coverage tile',
                  })
                covered.add(entry.tile)
              }
              if (group.coverage.length && covered.size !== tiles.size)
                context.addIssue({
                  code: 'custom',
                  path: ['coverage'],
                  message: 'Incomplete floor coverage',
                })
              if (group.floors.some((floor) => floor.layeredMapId !== group.id))
                context.addIssue({
                  code: 'custom',
                  path: ['floors'],
                  message: 'Invalid floor group',
                })
            }),
        ),
      }),
    )
    .min(1),
  mapNavigation: z.array(
    z.object({
      textId: z.string().min(1),
      id: z.number().int(),
      name: z.string().min(1),
      regionIds: navigationRegionIdsSchema,
      groups: z.array(
        z.object({
          textId: z.string().min(1),
          id: z.string().min(1),
          name: z.string().min(1),
          regionIds: navigationRegionIdsSchema.min(1),
        }),
      ),
    }),
  ),
  regionLabels: z.array(regionLabelSchema),
  echoLocations: z
    .array(
      z.object({
        ...pointBaseShape,
        markId: z.string().min(1).optional(),
        settlement: z
          .object({
            kind: z.enum(['NightmareSpawnPoint', 'MonsterSettlement']),
            dailyLimit: z.number().int().positive(),
          })
          .optional(),
        entityIds: z.array(z.number().int()),
        members: z
          .array(z.object({ echoId: z.string().min(1), count: z.number().int().positive() }))
          .min(1),
      }),
    )
    .min(1),
  navigationPoints: z
    .array(
      z
        .object({
          ...pointBaseShape,
          typeName: z.string().min(1),
          textId: z.string().min(1),
          typeId: z.string().min(1),
          pointType: z.enum([
            'central-beacon',
            'small-beacon',
            'weekly-boss',
            'normal-boss',
            'landmark',
          ]),
          kind: z.enum(['boss', 'entrance', 'landmark']),
          mode: z.enum(['fast-travel', 'entrance', 'landmark']),
          teleportCoordinate: gameCoordinateSchema.optional(),
        })
        .refine(
          (p) => (p.mode === 'fast-travel') === !!p.teleportCoordinate,
          'Invalid teleport destination',
        ),
    )
    .min(1),
  connectors: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      stateId: z.number().int(),
      fromLevelId: z.string().nullable(),
      toLevelId: z.string().nullable(),
      from: gameCoordinateSchema,
      to: gameCoordinateSchema,
      traversalCost: z.number().nonnegative(),
    }),
  ),
})

export const mapDatasetSchema = mapDatasetObjectSchema
  .superRefine(validateSonataEchoIds)
  .superRefine(validateMapNavigation)
  .superRefine(validateMapGravity)

const sourceSchema = mapDatasetObjectSchema.shape.source

export const mapDataSchema = mapDatasetObjectSchema
  .pick({ version: true, states: true })
  .extend({
    source: sourceSchema.omit({ gameFetchedAt: true, gameRevision: true, textureRevision: true }),
  })
  .strict()
export const mapCatalogDataSchema = mapDatasetObjectSchema
  .pick({ sonatas: true, echoes: true })
  .extend({
    source: sourceSchema.pick({ gameFetchedAt: true, gameRevision: true, textureRevision: true }),
  })
  .strict()
  .superRefine(validateSonataEchoIds)

export const mapTileOverridesSchema = z.record(
  z.string().regex(/^\d+_-?\d+_-?\d+$/u),
  z.object({
    url: mapTileUrlSchema,
    source: z.url({ protocol: /^https$/ }),
  }),
)
