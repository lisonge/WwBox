import type { Quest, QuestCatalog } from '#root/build/quest-catalog.ts'
import type { QuestFilters } from '#src/stores/quests/viewer.ts'
import { achievementReward, plainText } from '#src/core/accounts/achievement-view.ts'
import { tr } from '#src/i18n/index.ts'
import { orderQuests } from './chains.ts'

type Progress = { finished: number; total: number }

// Main quests first, then other kinds by catalog size, then companion and hidden quests.
const sidebarKindRank: Partial<Record<string, number>> = { 1: -1, 3: 1, 11: 2 }

// Astrite, Lustrous Tide, Radiant Tide and Forging Tide.
const featuredItemIds = [3, 50001, 50002, 50005]
export function featuredQuestRewards(rewards: Quest['rewards']) {
  return rewards.filter(({ id }) => featuredItemIds.includes(id))
}

export function questTitle(q: Quest, language: string) {
  return plainText(q.names[language]) || tr('ui.missingTitle') + ' ' + q.id
}

// The series heading and action parentheses are presentation, not search terms.
export function courierKeywords(title: string) {
  return title.replace(/[·（）()\s]+/gu, ' ').trim()
}

export function filterQuests(
  catalog: QuestCatalog,
  filters: QuestFilters,
  done: Set<number>,
  language: string,
  completedAchievements = new Set<number>(),
  hiddenCompletedIds: ReadonlySet<number> = done,
) {
  const query = filters.query.trim().toLocaleLowerCase()
  const courierQuery = courierKeywords(query)
  const kindProgress = new Map<string, Progress>()
  const versionCounts = new Map<string, number>()
  const labels = new Map<string, string>()
  const byId = new Map(catalog.quests.map((q) => [q.id, questTitle(q, language)]))
  const visible = new Set<number>()
  const summary = {
    total: catalog.quests.length,
    finished: 0,
    astrite: 0,
    completedAstrite: 0,
    hidden: 0,
    completedHidden: 0,
  }
  let stars = 0
  const units = new Map(
    Object.values(catalog.achievementUnits).map((unit) => {
      const completed = unit.members.filter((a) => completedAchievements.has(a.id))
      return [
        unit.id,
        {
          ...unit,
          finished: completed.length > 0,
          astrite: achievementReward(unit.members, completed),
        },
      ]
    }),
  )
  const achievementStars = new Map<number, number>()
  const counted = new Set<number>()
  const linked = { total: 0, earned: 0 }
  for (const q of catalog.quests) {
    const finished = done.has(q.id)
    summary.astrite += q.astrite
    if (q.kind === 11) summary.hidden++
    if (finished) {
      summary.finished++
      summary.completedAstrite += q.astrite
      if (q.kind === 11) summary.completedHidden++
    }
    const kind = String(q.kind)
    // Sidebar totals always describe the account, independent of list filters.
    addProgress(kindProgress, kind, finished)
    if (!labels.has(kind))
      labels.set(
        kind,
        q.kind === 11
          ? tr('quests.hidden')
          : q.kind === 10
            ? tr('quests.permanent')
            : (catalog.kinds[q.kind]?.[language] ?? tr('quests.other')),
      )
    if (!versionCounts.has(q.version)) versionCounts.set(q.version, 0)
    const bonus = q.achievementUnits.reduce((sum, id) => sum + units.get(id)!.astrite, 0)
    achievementStars.set(q.id, bonus)
    if (filters.stars && !q.astrite && !bonus) continue
    if (
      query &&
      ![q.names[language], q.names['zh-Hans'], q.series && tr('quests.' + q.series)].some(
        (text) => {
          const value = plainText(text).toLocaleLowerCase()
          return (
            value.includes(query) ||
            (q.courier && courierQuery && courierKeywords(value).includes(courierQuery))
          )
        },
      )
    )
      continue
    if (filters.kind && filters.kind !== kind) continue
    if (filters.hideCompleted && hiddenCompletedIds.has(q.id)) continue
    versionCounts.set(q.version, versionCounts.get(q.version)! + 1)
    if (filters.versions.length && !filters.versions.includes(q.version)) continue
    stars += q.astrite
    // A single achievement may require several quests in the filtered list.
    for (const id of q.achievementUnits) {
      if (counted.has(id)) continue
      counted.add(id)
      const unit = units.get(id)!
      linked.total += unit.astrite
      if (unit.finished) linked.earned += unit.astrite
    }
    visible.add(q.id)
  }
  const kindLabels = new Map(
    [...labels].sort(
      ([a], [b]) =>
        (sidebarKindRank[a] ?? 0) - (sidebarKindRank[b] ?? 0) ||
        kindProgress.get(b)!.total - kindProgress.get(a)!.total,
    ),
  )
  const kindOrder = [...kindLabels.keys()].map(Number)
  return {
    catalog,
    query,
    // A courier match can span the series heading, NPC name and area/action label.
    courierTerms: courierQuery ? [...new Set(courierQuery.split(' '))] : query,
    ...orderQuests(catalog, visible, kindOrder),
    kindProgress,
    versionCounts,
    kindLabels,
    byId,
    kindById: new Map(catalog.quests.map((q) => [q.id, String(q.kind)])),
    summary,
    stars,
    done,
    units,
    achievementStars,
    linked,
    completedAchievements,
  }
}
function addProgress(counts: Map<string, Progress>, key: string, finished: boolean) {
  const value = counts.get(key) ?? { finished: 0, total: 0 }
  value.total++
  if (finished) value.finished++
  counts.set(key, value)
}
export type QuestList = ReturnType<typeof filterQuests>
