import { readFile } from 'node:fs/promises'
import { parseCatalog, type CatalogAchievement } from '#src/features/achievements/lib/model.ts'

type Texts = Record<string, { title: string | null; description?: string | null }>
interface Item extends Pick<
  CatalogAchievement,
  'version' | 'exclusiveGroupId' | 'roleRequirement'
> {
  id: number
  groupId: number
  categoryId: number
  inMainMenu: boolean
  hidden: boolean
  nextLink: number
  titleKey: string
  descriptionKey: string
  level: number
  astrite: number
  rewards: { itemId: number; quantity: number }[]
  texts: Texts
}
export interface Catalog {
  schemaVersion: number
  gameDataVersion: string
  source: string
  resourceFingerprint: string | null
  astriteItem: { id: number; names: Record<string, string | null> }
  collectedAt: string
  languages: string[]
  categories: { id: number; inMainMenu: boolean; texts: Texts }[]
  groups: { id: number; categoryId: number; sort: number; enabled: boolean; texts: Texts }[]
  achievements: Item[]
}
export async function readCatalog(): Promise<Catalog> {
  return JSON.parse(
    await readFile(new URL('../data/achievement-catalog.json', import.meta.url), 'utf8'),
  )
}

export function buildAchievementCatalog(c: Catalog) {
  const previous = new Map<number, number>()
  for (const { id, nextLink } of c.achievements)
    if (nextLink > 0 && !previous.has(nextLink)) previous.set(nextLink, id)
  const achievements = c.achievements.map((a) => ({
    id: a.id,
    version: a.version,
    exclusiveGroupId: a.exclusiveGroupId,
    roleRequirement: a.roleRequirement,
    groupId: a.groupId,
    categoryId: a.categoryId,
    inMainMenu: a.inMainMenu,
    hidden: a.hidden,
    titleKey: a.titleKey,
    descriptionKey: a.descriptionKey,
    level: a.level,
    astrite: a.astrite,
    rewards: a.rewards,
    texts: a.texts,
    previousId: previous.get(a.id) ?? -1,
    nextId: a.nextLink,
  }))
  const catalog = {
    collectedAt: c.collectedAt,
    languages: c.languages,
    categories: c.categories
      .filter((c) => c.inMainMenu)
      .map((category) => ({
        id: category.id,
        texts: category.texts,
        groups: c.groups
          .filter((g) => g.categoryId === category.id)
          .map((g) => ({
            id: g.id,
            categoryId: g.categoryId,
            sort: g.sort,
            enabled: g.enabled,
            texts: g.texts,
            achievementIds: achievements.filter((a) => a.groupId === g.id).map((a) => a.id),
          })),
      })),
    achievements,
  }
  return parseCatalog(catalog)
}

export async function serializeCatalog() {
  return JSON.stringify(buildAchievementCatalog(await readCatalog()))
}
