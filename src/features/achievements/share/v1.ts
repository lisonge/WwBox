import { isFinished, type AchievementView } from '../lib/data.ts'
import { createAchievementView, type AchievementCatalog } from '../lib/model.ts'
import { tr } from '#src/i18n/index.ts'
import { rankSelection, unrankSelection } from './combinadic.ts'

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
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

function uint(value: bigint) {
  let result = ''
  while (value >= 32n) {
    result += alphabet[32 + Number(value & 31n)]
    value >>= 5n
  }
  return result + alphabet[Number(value)]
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
  const total = completed.filter(Boolean).length
  const reverse = total > ids.length / 2
  const flags = Number(reverse) | (dynamic ? 2 : 0)
  const k = reverse ? ids.length - total : total
  let { rank, width } = rankSelection(reverse ? completed.map((bit) => !bit) : completed, k)
  let body = ''
  for (let i = 0; i < width; i++) {
    body = alphabet[Number(rank & 63n)] + body
    rank >>= 6n
  }
  return (
    alphabet[major] +
    alphabet[minor] +
    uint(BigInt(data.uid ?? 0)) +
    alphabet[flags] +
    uint(BigInt(k)) +
    body
  )
}

export function decodeV1(catalog: AchievementCatalog, payload: string) {
  let offset = 0
  function digit() {
    const value = alphabet.indexOf(payload[offset++])
    if (value < 0) throw new Error('Invalid achievement share digit')
    return value
  }
  function readUint() {
    let value = 0n
    for (let shift = 0n; ; shift += 5n) {
      const part = digit()
      value |= BigInt(part & 31) << shift
      if (part < 32) {
        if (shift && !part) throw new Error('Non-canonical achievement share integer')
        return value
      }
    }
  }
  const version = digit() + '.' + digit()
  if (!gameVersions(catalog).includes(version)) return null
  const uid = readUint()
  const flags = digit()
  const reverse = !!(flags & 1)
  const ids = shareIds(catalog, version, !!(flags & 2))
  const k = Number(readUint())
  const width = payload.length - offset
  if (flags > 3 || k * 2 + Number(reverse) > ids.length || width > Math.ceil(ids.length / 6))
    throw new Error('Invalid achievement share header')
  let rank = 0n
  while (offset < payload.length) rank = (rank << 6n) | BigInt(digit())
  const bits = unrankSelection(ids.length, k, rank, width)
  const completed = new Set(ids.filter((_, i) => bits[i] !== reverse))
  return { version, uid: uid ? uid.toString() : null, ids, completed }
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
