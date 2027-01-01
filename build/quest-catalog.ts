import { readFile } from 'node:fs/promises'
import type { collectQuests } from '../scripts/quests/collect.ts'
import type { ItemCatalog } from '../scripts/items/collect.ts'
import type { Catalog } from './public-catalog.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import {
  getAchievementUnits,
  getExclusiveAchievements,
} from '#src/core/accounts/achievement-view.ts'

type Source = Awaited<ReturnType<typeof collectQuests>>
type Texts = Record<string, { title: string | null }>
const languages = Object.values(contentLanguageCodes)
function titles(texts: Texts) {
  return Object.fromEntries(
    languages.map((lang) => [lang, texts[lang]?.title?.replace(/^dnt\//i, '') ?? null]),
  )
}
function labels(rows: { id: number; texts: Texts }[]) {
  return Object.fromEntries(rows.map((row) => [row.id, titles(row.texts)]))
}

type Link = 'completion' | 'step' | 'all' | 'any' | 'related'
function linkedAchievements(source: Source, catalog: Catalog, owner: Map<number, number>) {
  const links = new Map<number, { type: Link; quests: Set<number> }>()
  function link(id: number, questId: number, type: Link) {
    const group = owner.get(questId)
    if (!group) return
    const entry = links.get(id) ?? { type, quests: new Set<number>() }
    entry.quests.add(group)
    links.set(id, entry)
  }
  for (const q of source.quests) {
    for (const id of q.completionAchievementIds) link(id, q.id, 'completion')
    for (const id of q.stepAchievementIds) link(id, q.id, 'step')
    for (const id of q.branchAchievementIds ?? []) link(id, q.id, 'related')
  }
  for (const { id, relation, conditions } of source.compoundAchievements)
    for (const c of conditions)
      if (c.type === 'NewQuestState' || c.type === 'NewQuestStepState')
        link(id, Number(c.params.NewQuestId), relation)
  for (const g of source.permanentGroups)
    for (const id of g.relatedAchievementIds ?? []) link(id, g.id, 'related')

  const items = catalog.achievements.filter((a) => a.inMainMenu && links.has(a.id))
  if (items.length !== links.size) throw Error('Missing linked achievement in main catalog')
  const byQuest = new Map<number, number[]>()
  const units = getAchievementUnits(items, getExclusiveAchievements(items)).map((group) => {
    const members = group.map(({ id, astrite, texts }) => ({
      id,
      astrite,
      type: links.get(id)!.type,
      texts: Object.fromEntries(languages.map((lang) => [lang, texts[lang]])),
    }))
    const id = members[0].id
    const questIds = [...new Set(group.flatMap((a) => [...links.get(a.id)!.quests]))]
    for (const q of questIds) byQuest.set(q, [...(byQuest.get(q) ?? []), id])
    return { id, members, questIds }
  })
  return { byQuest, units: Object.fromEntries(units.map((unit) => [unit.id, unit])) }
}

export async function buildQuestCatalog(achievements: Catalog) {
  const source: Source = JSON.parse(
    await readFile(new URL('../data/quest-catalog.json', import.meta.url), 'utf8'),
  )
  const itemCatalog: ItemCatalog = JSON.parse(
    await readFile(new URL('../data/item-catalog.json', import.meta.url), 'utf8'),
  )
  if (source.revision !== itemCatalog.revision)
    throw Error('Quest and item revisions differ. Run pnpm quest:sync')
  const byId = new Map(source.quests.map((q) => [q.id, q]))
  const owner = new Map<number, number>()
  for (const g of source.permanentGroups)
    for (const id of [...g.requiredIds, ...g.alternativeIds]) owner.set(id, g.id)
  const { byQuest, units } = linkedAchievements(source, achievements, owner)

  const quests = source.permanentGroups.map((g) => {
    const q = byId.get(g.id)!
    const parts = g.requiredIds.map((id) => byId.get(id)!)
    // Alternative routes share a preview. A stage can also repeat the same drop.
    if (g.alternativeIds.length) parts.push(byId.get(g.alternativeIds[0])!)
    const rewards = new Map<number, number>()
    for (const part of new Map(parts.map((p) => [p.dropId, p])).values()) {
      for (const r of part.rewards) rewards.set(r.itemId, (rewards.get(r.itemId) ?? 0) + r.quantity)
    }
    const date = source.openDates.find((d) =>
      parts.some((p) => p.conditions.some((c) => c.Type === 'OpenDate' && c.DateId === d.dateId)),
    )
    const opens = date
      ? { time: date.serverTime, estimated: !g.requiredIds.includes(date.confirmedQuestId) }
      : undefined
    return {
      id: q.id,
      requiredIds: g.requiredIds,
      alternativeIds: g.alternativeIds,
      version: q.version,
      kind: q.typeId,
      names: titles(q.texts),
      series: g.series,
      courier: q.courier,
      pre: g.pre ?? [],
      stepPre: g.stepPre,
      alternative: g.alternativeIds.length > 0,
      opens,
      achievementUnits: byQuest.get(q.id) ?? [],
      astrite: rewards.get(3) ?? 0,
      rewards: [...rewards].map(([id, quantity]) => ({ id, quantity })),
    }
  })
  const rewardIds = new Set(quests.flatMap((q) => q.rewards.map((r) => r.id)))
  const items = Object.fromEntries(
    [...rewardIds].map((id) => {
      const item = itemCatalog.items[id]
      if (!item?.iconUrl) throw Error('Missing quest reward or icon: ' + id)
      return [id, { names: item.names, iconUrl: item.iconUrl }]
    }),
  )
  return {
    quests,
    displayOrder: source.displayOrder,
    storyOrder: source.storyOrder,
    achievementUnits: units,
    kinds: labels(source.categories),
    items,
  }
}
export type QuestCatalog = Awaited<ReturnType<typeof buildQuestCatalog>>
export type Quest = QuestCatalog['quests'][number]
