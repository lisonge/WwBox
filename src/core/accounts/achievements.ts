import { tr } from '#src/i18n/index.ts'
import { z } from 'zod'

const progress = z.object({
  id: z.number().int().positive(),
  previousId: z.number().int(),
  nextId: z.number().int(),
  currentProgress: z.number().finite().nonnegative().nullable(),
  maxProgress: z.number().finite().nonnegative().nullable(),
  hasGetReward: z.boolean().nullable(),
  finishTimeRaw: z.number().finite().nonnegative().nullable(),
})
export const accountSchema = z
  .object({
    schemaVersion: z.literal(3),
    kind: z.literal('account-progress'),
    complete: z.literal(true),
    uid: z
      .string()
      .regex(/^[1-9][0-9]*$/)
      .nullable(),
    capturedAt: z.iso.datetime({ offset: true }),
    resourceFingerprint: z.string().min(1),
    count: z.number().int().positive(),
    completedCount: z.number().int().nonnegative(),
    starCount: z.number().int().nonnegative(),
    groupStates: z.array(z.object({ id: z.number().int().positive(), unlocked: z.boolean() })),
    achievements: z.array(progress),
  })
  .superRefine((data, context) => {
    if (
      data.count !== data.achievements.length ||
      new Set(data.achievements.map((a) => a.id)).size !== data.count
    )
      context.addIssue({ code: 'custom', message: tr('ui.invalidAccountCount') })
    if (new Set(data.groupStates.map((g) => g.id)).size !== data.groupStates.length)
      context.addIssue({ code: 'custom', message: tr('ui.duplicateGroups') })
  })
export type AccountData = z.infer<typeof accountSchema>

export function completionStatus(progress?: AccountData['achievements'][number]) {
  if (progress?.hasGetReward) return 'reward_claimed'
  if ((progress?.finishTimeRaw ?? 0) > 0) return 'completed'
}

export function parseAccount(input: unknown): AccountData {
  const parsed = accountSchema.safeParse(input)
  if (!parsed.success) throw new Error(tr('ui.invalidAccount') + parsed.error.issues[0].message)
  return parsed.data
}
