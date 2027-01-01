import { tr } from '#src/i18n/index.ts'
import { exclusionReason } from '#src/core/catalog/exclusions.ts'
import { parseAccount, type AccountData } from './achievements.ts'
import {
  createAchievementView,
  type Achievement,
  type AchievementCatalog,
  type AchievementView,
} from '#src/core/catalog/model.ts'
export type { Achievement, AchievementView, Category, Group } from '#src/core/catalog/model.ts'

export function parseAccountView(input: unknown, catalog?: AchievementCatalog): AchievementView {
  const account = parseAccount(input)
  if (!catalog) throw new Error(tr('ui.readError'))
  return createAchievementView(catalog, account)
}
export type StatusFilter = 'all' | 'finished' | 'in_progress' | 'unknown'
export type VisibilityFilter = 'all' | 'hidden' | 'normal' | 'visible' | 'invisible'
export type Filters = {
  query: string
  language: string
  category?: number | null
  group: number | null
  hideCompleted?: boolean
  status?: StatusFilter
  visibility?: VisibilityFilter
  sort?: 'id' | 'reward' | 'progress'
}

export function exportPayload(data: AchievementView): AccountData {
  if (data.account) return parseAccount(data.account)
  return parseAccount({
    schemaVersion: 3,
    kind: 'account-progress',
    complete: true,
    uid: data.uid,
    capturedAt: data.capturedAt,
    resourceFingerprint: 'manual',
    count: data.achievements.length,
    completedCount: data.completedCount,
    starCount: data.starCount,
    groupStates: data.categories.flatMap((category) =>
      category.groups.map(({ id, unlocked }) => ({ id, unlocked })),
    ),
    achievements: data.achievements.map(
      ({ id, previousId, nextId, currentProgress, maxProgress, hasGetReward, finishTimeRaw }) => ({
        id,
        previousId,
        nextId,
        currentProgress,
        maxProgress,
        hasGetReward,
        finishTimeRaw,
      }),
    ),
  })
}

export function editAchievement(
  data: AchievementView,
  id: number,
  completed: boolean,
  catalog?: AchievementCatalog,
  exclusive?: { ids: readonly number[]; replace: boolean },
): AchievementView {
  const item = data.achievements.find((entry) => entry.id === id)
  if (!item) return data
  const stages = getAchievementStages(data.achievements).get(id) ?? [item]
  const index = stages.findIndex((entry) => entry.id === id)
  const targets = completed ? stages.slice(0, index + 1) : stages.slice(index)
  const changed = targets.filter(
    (entry) => entry.status === 'unknown' || isFinished(entry) !== completed,
  )

  const replaced = completed
    ? data.achievements.filter(
        (entry) => entry.id !== id && exclusive?.ids.includes(entry.id) && isFinished(entry),
      )
    : []
  if (replaced.length && !exclusive?.replace) return data
  if (!changed.length && !replaced.length) return data

  const capturedAt = new Date(Math.max(Date.now(), Date.parse(data.capturedAt) + 1)).toISOString()
  function progressFor(entry: Achievement, finished: boolean) {
    const maxProgress = Math.max(1, entry.maxProgress ?? 0)
    return {
      id: entry.id,
      previousId: entry.previousId,
      nextId: entry.nextId,
      currentProgress: finished ? maxProgress : 0,
      maxProgress,
      hasGetReward: false,
      finishTimeRaw: finished ? Math.floor(Date.parse(capturedAt) / 1000) : null,
    }
  }
  const changes = [
    ...changed.map((entry) => progressFor(entry, completed)),
    ...replaced.map((entry) => progressFor(entry, false)),
  ]
  const byId = new Map(changes.map((progress) => [progress.id, progress]))
  const completedIds = new Set(completed ? changed.map((entry) => entry.id) : [])
  const completedDelta = changed.reduce(
    (sum, entry) => sum + Number(completed) - Number(isFinished(entry)),
    -replaced.length,
  )
  const astriteDelta = changed.reduce(
    (sum, entry) => sum + (Number(completed) - Number(isFinished(entry))) * entry.astrite,
    -replaced.reduce((sum, entry) => sum + entry.astrite, 0),
  )
  const totals = {
    capturedAt,
    completedCount: Math.max(0, data.completedCount + completedDelta),
    starCount: Math.max(0, data.starCount + astriteDelta),
  }
  const account = data.account
  if (account) {
    const achievements = [
      ...account.achievements.filter((entry) => !byId.has(entry.id)),
      ...changes,
    ]
    return parseAccountView(
      { ...account, ...totals, count: achievements.length, achievements },
      catalog,
    )
  }

  return {
    ...data,
    ...totals,
    achievements: data.achievements.map((entry) => {
      const progress = byId.get(entry.id)
      if (!progress) return entry
      const finished = completedIds.has(entry.id)
      return {
        ...entry,
        ...progress,
        status: finished ? 'completed' : 'in_progress',
        progressSource: 'manual',
      }
    }),
  }
}

// Render text as text, not HTML. Remove only known Unreal rich-text tags.
export function plainText(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/<\/?(?:color|size|b|i|u)(?:=[^>]*)?>|<\/>/gi, '')
    .replace(/\\n/g, '\n')
}
export function titleOf(
  value: Pick<Achievement, 'texts'>,
  language: string,
  fallback: string,
): string {
  return plainText(value.texts[language]?.title) || fallback
}
export function isFinished(item: Achievement): boolean {
  return item.status === 'reward_claimed' || item.status === 'completed'
}

export function getAchievementStars(item: Achievement, stages?: readonly Achievement[]) {
  const level = Math.min(3, Math.max(1, Math.trunc(item.level)))
  if (item.nextId === -1) return { slots: level, lit: isFinished(item) ? level : 0 }
  if (isFinished(item)) return { slots: 3, lit: level }
  if (item.visibleForAccount && item.status !== 'unknown') return { slots: 3, lit: level - 1 }

  // The website also lists stages that the game would hide. Use recorded progress
  // from earlier stages for those rows, including when there is no account snapshot.
  let lit = 0
  for (const stage of stages ?? []) {
    if (stage.id === item.id) break
    if (isFinished(stage)) lit = Math.max(lit, Math.min(level - 1, Math.trunc(stage.level)))
  }
  return { slots: 3, lit }
}

export function getAchievementStages(items: Achievement[]) {
  const byId = new Map(items.map((item) => [item.id, item]))
  const nextById = new Map<number, Achievement>()
  const following = new Set<number>()
  for (const item of items) {
    const next = item.nextId > 0 ? byId.get(item.nextId) : undefined
    if (next?.previousId !== item.id || next.groupId !== item.groupId) continue
    nextById.set(item.id, next)
    following.add(next.id)
  }

  const stagesById = new Map<number, Achievement[]>()
  for (const item of items) {
    if (following.has(item.id) || !nextById.has(item.id)) continue
    const stages = [item]
    for (let next = nextById.get(item.id); next; next = nextById.get(next.id)) stages.push(next)
    for (const stage of stages) stagesById.set(stage.id, stages)
  }
  return stagesById
}

export function progressRatio(item: Achievement): number {
  if (isFinished(item)) return 1
  if (item.currentProgress === null || item.maxProgress === null || item.maxProgress <= 0) return 0
  return Math.min(1, Math.max(0, item.currentProgress / item.maxProgress))
}
type ExclusiveAchievements<T = Achievement> = ReadonlyMap<number, readonly T[]>

export function getExclusiveAchievements<T extends Pick<Achievement, 'id' | 'exclusiveGroupId'>>(
  items: T[],
): ExclusiveAchievements<T> {
  const groups = new Map<number, T[]>()
  for (const item of items) {
    const id = item.exclusiveGroupId
    if (id !== undefined) groups.set(id, [...(groups.get(id) ?? []), item])
  }
  const exclusiveById = new Map<number, T[]>()
  for (const members of groups.values()) {
    if (members.length < 2) continue
    members.sort((a, b) => a.id - b.id)
    for (const item of members) exclusiveById.set(item.id, members)
  }
  return exclusiveById
}

export function getAchievementUnits<T extends { id: number }>(
  items: T[],
  exclusiveById?: ExclusiveAchievements<T>,
) {
  const remaining = new Map(items.map((item) => [item.id, item]))
  return items.flatMap((item) => {
    if (!remaining.has(item.id)) return []
    return [
      (exclusiveById?.get(item.id) ?? [item]).flatMap(({ id }) => {
        const member = remaining.get(id)
        remaining.delete(id)
        return member ?? []
      }),
    ]
  })
}

export function filterAchievements(
  items: Achievement[],
  filters: Filters,
  stagesById = getAchievementStages(items),
  hiddenCompletedIds?: ReadonlySet<number>,
  exclusiveById?: ExclusiveAchievements,
): Achievement[] {
  const query = filters.query.trim().toLocaleLowerCase()
  function matchesQuery(item: Achievement) {
    const translated = item.texts[filters.language]
    const searchable =
      `${plainText(translated?.title)} ${plainText(translated?.description)} ${plainText(item.texts['zh-Hans']?.title)} ${plainText(item.texts['zh-Hans']?.description)}`.toLocaleLowerCase()
    return searchable.includes(query)
  }
  function matchesFilters(item: Achievement) {
    if (filters.category != null && item.categoryId !== filters.category) return false
    if (filters.group !== null && item.groupId !== filters.group) return false
    if (filters.status === 'finished' && !isFinished(item)) return false
    if (
      filters.status &&
      !['all', 'finished'].includes(filters.status) &&
      item.status !== filters.status
    )
      return false
    if (
      (filters.visibility === 'hidden' && !item.hidden) ||
      (filters.visibility === 'normal' && item.hidden)
    )
      return false
    if (
      (filters.visibility === 'visible' && !item.visibleForAccount) ||
      (filters.visibility === 'invisible' && item.visibleForAccount)
    )
      return false
    return (
      !query ||
      (exclusiveById?.has(item.id)
        ? matchesQuery(item)
        : (stagesById.get(item.id) ?? [item]).some(matchesQuery))
    )
  }
  const eligible = items.filter((item) => item.inMainMenu && !exclusionReason(item))
  const matches = getAchievementUnits(eligible, exclusiveById)
    .filter(
      (members) =>
        !(
          filters.hideCompleted &&
          members.some((item) => hiddenCompletedIds?.has(item.id) ?? isFinished(item))
        ) && members.some(matchesFilters),
    )
    .flat()
    .sort((a, b) =>
      filters.sort === 'reward'
        ? b.astrite - a.astrite || a.id - b.id
        : filters.sort === 'progress'
          ? progressRatio(b) - progressRatio(a) || a.id - b.id
          : a.id - b.id,
    )
  const remaining = new Set(matches.map((item) => item.id))
  return matches.flatMap((item) => {
    if (!remaining.has(item.id)) return []
    const members =
      exclusiveById?.get(item.id) ??
      (stagesById.get(item.id) ?? [item]).filter((stage) => !exclusiveById?.has(stage.id))
    return members.filter((member) => remaining.delete(member.id))
  })
}

export function achievementReward<T extends { astrite: number }>(members: T[], completed: T[]) {
  return Math.max(...(completed.length ? completed : members).map((item) => item.astrite))
}

export function summarize(items: Achievement[], exclusiveById?: ExclusiveAchievements) {
  const units = getAchievementUnits(
    items.filter((item) => !exclusionReason(item)),
    exclusiveById,
  )
  const summary = {
    total: units.length,
    finished: 0,
    hidden: 0,
    completedAstrite: 0,
    incompleteAstrite: 0,
    unknownAstrite: 0,
    unknown: 0,
    astrite: 0,
  }
  for (const members of units) {
    const completed = members.filter(isFinished)
    const reward = achievementReward(members, completed)
    summary.astrite += reward
    if (members.some((item) => item.hidden)) summary.hidden++
    if (completed.length) {
      summary.finished++
      summary.completedAstrite += reward
    } else if (members.some((item) => item.status === 'in_progress')) {
      summary.incompleteAstrite += reward
    } else {
      summary.unknown++
      summary.unknownAstrite += reward
    }
  }
  return summary
}
