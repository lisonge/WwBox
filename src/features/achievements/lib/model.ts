import { z } from 'zod'
import { tr } from '#src/i18n/index.ts'
import type { AccountData } from './account.ts'
import { exclusionReason, type ExclusionReason } from './exclusions.ts'

const texts = z.record(
  z.string(),
  z
    .object({
      title: z.string().nullable(),
      description: z.string().nullable().optional(),
    })
    .strict(),
)
const catalogAchievementSchema = z
  .object({
    id: z.number().int(),
    version: z
      .string()
      .regex(/^\d+\.\d+$/)
      .nullable(),
    exclusiveGroupId: z.number().int().positive().optional(),
    roleRequirement: z
      .object({
        roleIds: z.array(z.number().int().positive()).min(1),
        requirement: z.string().min(1),
        mode: z.literal(true).optional(),
      })
      .strict()
      .optional(),
    categoryId: z.number().int(),
    groupId: z.number().int(),
    hidden: z.boolean(),
    inMainMenu: z.boolean(),
    previousId: z.number().int(),
    nextId: z.number().int(),
    titleKey: z.string().nullable(),
    descriptionKey: z.string().nullable(),
    level: z.number(),
    astrite: z.number().nonnegative(),
    rewards: z.array(z.object({ itemId: z.number(), quantity: z.number() }).strict()),
    texts,
  })
  .strict()
const catalogGroupSchema = z
  .object({
    id: z.number().int(),
    categoryId: z.number().int(),
    sort: z.number(),
    enabled: z.boolean(),
    texts,
    achievementIds: z.array(z.number().int()),
  })
  .strict()
const catalogSchema = z
  .object({
    collectedAt: z.iso.datetime({ offset: true }),
    languages: z.array(z.string()).min(1),
    categories: z.array(
      z
        .object({
          id: z.number().int(),
          texts,
          groups: z.array(catalogGroupSchema),
        })
        .strict(),
    ),
    achievements: z.array(catalogAchievementSchema),
  })
  .strict()

export type AchievementCatalog = z.infer<typeof catalogSchema>
export type CatalogAchievement = z.infer<typeof catalogAchievementSchema>
export type Achievement = CatalogAchievement & {
  currentProgress: number | null
  maxProgress: number | null
  hasGetReward: boolean | null
  finishTimeRaw: number | null
  status: 'reward_claimed' | 'completed' | 'in_progress' | 'unknown'
  visibleForAccount: boolean
  visibilityReason: string
  progressSource: 'account' | 'catalog-only' | 'manual'
}
export type Group = z.infer<typeof catalogGroupSchema> & { unlocked: boolean }
export type Category = Omit<AchievementCatalog['categories'][number], 'groups'> & {
  groups: Group[]
}
export interface AchievementView {
  excludedItems: (Pick<Achievement, 'id' | 'texts'> & { reason: ExclusionReason })[]
  uid: string | null
  capturedAt: string
  count: number
  completedCount: number
  starCount: number
  categories: Category[]
  achievements: Achievement[]
  account: AccountData | null
  unknownCatalogIds: number[]
}

export function createCatalogAchievement(definition: CatalogAchievement): Achievement {
  return {
    ...definition,
    currentProgress: null,
    maxProgress: null,
    hasGetReward: null,
    finishTimeRaw: null,
    status: 'unknown',
    visibleForAccount: false,
    visibilityReason: 'catalog-preview',
    progressSource: 'catalog-only',
  }
}

export function parseCatalog(input: unknown): AchievementCatalog {
  const result = catalogSchema.safeParse(input)
  if (!result.success) throw new Error(tr('ui.invalidExport'))
  const catalog = result.data
  const index = new Map(catalog.achievements.map((item) => [item.id, item]))
  if (index.size !== catalog.achievements.length) throw new Error(tr('ui.invalidCount'))
  const referenced = new Set<number>()
  for (const category of catalog.categories)
    for (const group of category.groups) {
      if (group.categoryId !== category.id) throw new Error(tr('ui.invalidCategory'))
      for (const id of group.achievementIds) {
        const item = index.get(id)
        if (
          !item?.inMainMenu ||
          item.groupId !== group.id ||
          item.categoryId !== category.id ||
          referenced.has(id)
        )
          throw new Error(tr('ui.invalidReferences'))
        referenced.add(id)
      }
    }
  if (referenced.size !== catalog.achievements.filter((item) => item.inMainMenu).length)
    throw new Error(tr('ui.incompleteCatalog'))
  return catalog
}

export function createAchievementView(
  catalog: AchievementCatalog,
  account: AccountData | null = null,
): AchievementView {
  const states = new Map(account?.achievements.map((item) => [item.id, item]))
  const unlocked = new Map(account?.groupStates.map((group) => [group.id, group.unlocked]))
  const knownIds = new Set(catalog.achievements.map((item) => item.id))
  const groups = new Map(
    catalog.categories.flatMap((category) => category.groups.map((group) => [group.id, group])),
  )
  const excludedItems: AchievementView['excludedItems'] = []
  const achievements = catalog.achievements
    .filter((item) => item.inMainMenu)
    .map((definition): Achievement => {
      if (!account) return createCatalogAchievement(definition)
      const progress = states.get(definition.id)
      const currentProgress = progress?.currentProgress ?? null
      const maxProgress = progress?.maxProgress ?? null
      const hasGetReward = progress?.hasGetReward ?? null
      const finishTimeRaw = progress?.finishTimeRaw ?? null
      const status =
        hasGetReward === true
          ? 'reward_claimed'
          : (finishTimeRaw ?? 0) > 0
            ? 'completed'
            : currentProgress === null || maxProgress === null
              ? 'unknown'
              : 'in_progress'
      const previousId = progress?.previousId ?? definition.previousId
      const nextId = progress?.nextId ?? definition.nextId
      const reason =
        !progress || maxProgress === null
          ? 'progress_unavailable'
          : !groups.get(definition.groupId)?.enabled || unlocked.get(definition.groupId) !== true
            ? 'group_unavailable'
            : definition.hidden && status !== 'completed' && status !== 'reward_claimed'
              ? 'hidden_until_completed'
              : previousId !== -1 && states.get(previousId)?.hasGetReward !== true
                ? 'previous_reward_unclaimed'
                : hasGetReward === true && nextId > 0
                  ? 'replaced_by_next_stage'
                  : 'visible'
      return {
        ...definition,
        currentProgress,
        maxProgress,
        hasGetReward,
        finishTimeRaw,
        previousId,
        nextId,
        status,
        visibleForAccount: reason === 'visible',
        visibilityReason: reason,
        progressSource: progress ? 'account' : 'catalog-only',
      }
    })
    .filter((item) => {
      const reason = exclusionReason(item)
      if (reason) excludedItems.push({ id: item.id, texts: item.texts, reason })
      return !reason
    })
  const retainedIds = new Set(achievements.map((item) => item.id))
  return {
    uid: account?.uid ?? null,
    excludedItems,
    capturedAt: account?.capturedAt ?? catalog.collectedAt,
    count: achievements.length,
    completedCount: account?.completedCount ?? 0,
    starCount: account?.starCount ?? 0,
    categories: catalog.categories.map((category) => ({
      ...category,
      groups: [...category.groups]
        .sort((a, b) => a.sort - b.sort || a.id - b.id)
        .map((group) => ({
          ...group,
          unlocked: unlocked.get(group.id) === true,
          achievementIds: group.achievementIds.filter((id) => retainedIds.has(id)),
        })),
    })),
    achievements,
    account,
    unknownCatalogIds:
      account?.achievements.filter((item) => !knownIds.has(item.id)).map((item) => item.id) ?? [],
  }
}
