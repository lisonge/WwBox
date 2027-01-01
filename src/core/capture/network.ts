import { tr } from '#src/i18n/index.ts'
import { z } from 'zod'
import type { AchievementCatalog } from '#src/core/catalog/model.ts'
import type { AccountData } from '#src/core/accounts/achievements.ts'

const captureSchema = z.object({
  uid: z.string(),
  userName: z.string(),
  capturedAt: z.iso.datetime({ offset: true }),
  resourceFingerprint: z.string().min(1),
  finishCount: z.number(),
  starCount: z.number(),
  groups: z.array(z.object({ id: z.number(), finishTime: z.number(), isReceive: z.boolean() })),
  achievements: z.array(
    z.object({
      id: z.number(),
      finishTime: z.number(),
      isReceive: z.boolean(),
      progress: z.number(),
    }),
  ),
  chestCounts: z.array(
    z.object({
      targetType: z.number(),
      targetId: z.number(),
      statType: z.number(),
      current: z.number(),
      total: z.number(),
    }),
  ),
  chestSlots: z.array(z.object({ field: z.number(), slotId: z.number(), markId: z.number() })),
  explore: z.array(
    z.object({
      areaId: z.number(),
      percent: z.number(),
      items: z.array(
        z.object({
          id: z.number(),
          percent: z.number(),
          current: z.number(),
          total: z.number(),
          unlock: z.boolean(),
        }),
      ),
    }),
  ),
})
export type NetworkCaptureData = z.infer<typeof captureSchema>

export function parseNetworkCapture(input: unknown): NetworkCaptureData {
  const parsed = captureSchema.safeParse(input)
  if (!parsed.success) throw new Error(tr('ui.invalidAccount'))
  return parsed.data
}

// A newer game can report IDs absent from the installed catalog. Preserve
// them in the raw archive so the next catalog can display that progress.
export function accountFromCapture(
  capture: NetworkCaptureData,
  catalog: AchievementCatalog,
): AccountData {
  const progress = new Map(capture.achievements.map((entry) => [entry.id, entry]))
  const definitions = new Map(catalog.achievements.map((item) => [item.id, item]))
  const ids = new Set([...definitions.keys(), ...progress.keys()])
  const achievements = Array.from(ids, (id) => {
    const definition = definitions.get(id)
    const entry = progress.get(id)
    return {
      id,
      previousId: definition?.previousId ?? -1,
      nextId: definition?.nextId ?? -1,
      currentProgress: entry ? entry.progress : null,
      maxProgress: null,
      hasGetReward: entry ? entry.isReceive : null,
      finishTimeRaw: entry ? entry.finishTime : null,
    }
  })
  const serverGroups = new Set(capture.groups.map((group) => group.id))
  const groups = new Set(
    catalog.categories.flatMap((category) => category.groups.map((group) => group.id)),
  )
  for (const id of serverGroups) groups.add(id)
  const groupStates = Array.from(groups, (id) => ({ id, unlocked: serverGroups.has(id) }))
  return {
    schemaVersion: 3,
    kind: 'account-progress',
    complete: true,
    uid: /^[1-9][0-9]*$/.test(capture.uid) ? capture.uid : null,
    capturedAt: capture.capturedAt,
    resourceFingerprint: capture.resourceFingerprint,
    count: achievements.length,
    completedCount: achievements.filter((entry) => (entry.finishTimeRaw ?? 0) > 0).length,
    starCount: capture.starCount,
    groupStates,
    achievements,
  }
}
