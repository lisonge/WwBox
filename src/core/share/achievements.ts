import { isFinished, type AchievementView } from '#src/core/accounts/achievement-view.ts'
import { createAchievementView, type AchievementCatalog } from '#src/core/catalog/model.ts'
import { tr } from '#src/i18n/index.ts'
import { alphabet, encodeSelection, shareReader } from '#src/core/share/selection.ts'

const dynamicId = 400205

export function gameVersions(catalog: AchievementCatalog) {
  const versions = new Set<string>()
  for (const { version } of catalog.achievements) if (version) versions.add(version)
  return [...versions].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

// V1 freezes the version/ID order and exclusions independently of display order.
// 400205 is present only when the account has progress for it.
export function shareIds(catalog: AchievementCatalog, version: string, includeDynamic: boolean) {
  const versions = gameVersions(catalog)
  const end = versions.indexOf(version)
  if (end < 0) throw new Error('Unknown achievement version')
  const groups = new Map(versions.slice(0, end + 1).map((key) => [key, [] as number[]]))
  for (const { id, version } of catalog.achievements) {
    if (version && id !== 200704 && id !== 201541 && (id !== dynamicId || includeDynamic))
      groups.get(version)?.push(id)
  }
  return [...groups.values()].flatMap((ids) => ids.sort((a, b) => a - b))
}

export function encodeV1(catalog: AchievementCatalog, data: AchievementView) {
  const currentGameVersion = gameVersions(catalog).at(-1)!
  const [major, minor] = currentGameVersion.split('.').map(Number)
  const items = new Map(data.achievements.map((item) => [item.id, isFinished(item)]))
  const dynamic = items.has(dynamicId)
  const ids = shareIds(catalog, currentGameVersion, dynamic)
  if (ids.length !== items.size || ids.some((id) => !items.has(id)))
    throw new Error('Achievement share catalog mismatch')
  const completed = ids.map((id) => items.get(id)!)
  return alphabet[major] + alphabet[minor] + encodeSelection(data.uid, completed, dynamic)
}

export function decodeV1(catalog: AchievementCatalog, payload: string) {
  const { digit, selection } = shareReader(payload)
  const version = digit() + '.' + digit()
  if (!gameVersions(catalog).includes(version)) return null
  return { version, ...selection((dynamic) => shareIds(catalog, version, dynamic)) }
}

// A link carries completion bits only. Store them like manual edits, dated at import.
export function sharedArchive(
  catalog: AchievementCatalog,
  { ids, completed, uid }: { ids: number[]; completed: Set<number>; uid: string | null },
) {
  const definitions = new Map(catalog.achievements.map((item) => [item.id, item]))
  const now = new Date()
  let starCount = 0
  const achievements = ids.map((id) => {
    const item = definitions.get(id)
    if (!item) throw new Error(tr('ui.shareInvalid'))
    const finished = completed.has(id)
    if (finished) starCount += item.astrite
    return {
      id,
      previousId: item.previousId,
      nextId: item.nextId,
      currentProgress: Number(finished),
      maxProgress: 1,
      hasGetReward: false,
      finishTimeRaw: finished ? Math.floor(now.getTime() / 1000) : null,
    }
  })
  return createAchievementView(catalog, {
    schemaVersion: 3,
    kind: 'account-progress',
    complete: true,
    uid,
    capturedAt: now.toISOString(),
    resourceFingerprint: 'manual',
    count: achievements.length,
    completedCount: completed.size,
    starCount,
    groupStates: [],
    achievements,
  })
}
