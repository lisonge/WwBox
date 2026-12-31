import { z } from 'zod'
import { parseShareToken } from '#src/lib/share.ts'
import { encodeSelection, shareReader, uint } from '#src/lib/share-selection.ts'
import type { Quest } from '#root/build/quest-catalog.ts'

const schema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('quest-progress'),
    uid: z
      .string()
      .regex(/^[1-9][0-9]*$/)
      .nullable(),
    updatedAt: z.iso.datetime({ offset: true }).optional(),
    ids: z.array(z.number().int().positive()),
  })
  .strict()
export type QuestArchive = z.infer<typeof schema>
const rawSchema = schema
  .omit({ ids: true })
  .extend({
    schemaVersion: z.literal(2),
    finishedQuestIds: z.array(z.int32().positive()),
    manualOverrides: z.record(z.string().regex(/^[1-9]\d*$/), z.boolean()),
    capturedAt: z.iso.datetime({ offset: true }).optional(),
    resourceFingerprint: z.string().min(1).optional(),
  })
  .strict()
export type RawQuestArchive = z.infer<typeof rawSchema>
export type QuestFile = QuestArchive | RawQuestArchive

export function rawProgress(data: QuestFile): RawQuestArchive {
  if (data.schemaVersion === 2) return data
  return {
    kind: 'quest-progress',
    schemaVersion: 2,
    uid: data.uid,
    updatedAt: data.updatedAt,
    finishedQuestIds: [],
    manualOverrides: Object.fromEntries(data.ids.map((id) => [id, true])),
  }
}

export function questComplete(q: Quest, finished: Set<number>) {
  return (
    q.requiredIds.every((id) => finished.has(id)) &&
    (!q.alternativeIds.length || q.alternativeIds.some((id) => finished.has(id)))
  )
}
export function questIds(data: QuestFile, quests: Quest[]) {
  if (data.schemaVersion === 1) return data.ids
  const finished = new Set(data.finishedQuestIds)
  return quests
    .filter((q) => data.manualOverrides[q.id] ?? questComplete(q, finished))
    .map((q) => q.id)
}
export function markQuest(data: QuestFile, q: Quest, complete: boolean): QuestFile {
  const updatedAt = new Date().toISOString()
  if (data.schemaVersion === 1) {
    const ids = new Set(data.ids)
    if (complete) ids.add(q.id)
    else ids.delete(q.id)
    return { ...data, updatedAt, ids: [...ids] }
  }
  const manualOverrides = { ...data.manualOverrides }
  if (questComplete(q, new Set(data.finishedQuestIds)) === complete) delete manualOverrides[q.id]
  else manualOverrides[q.id] = complete
  return { ...data, updatedAt, manualOverrides }
}

// The previous checklist included this quest. Shares encode positions in sorted ID order.
const retiredQuestId = 181750007

export function parseQuestArchive(input: unknown, index: number[]) {
  const data = z.discriminatedUnion('schemaVersion', [schema, rawSchema]).parse(input)
  const ids = data.schemaVersion === 1 ? data.ids : data.finishedQuestIds
  if (new Set(ids).size !== ids.length) throw Error('Duplicate quest IDs')
  // The game archive spans all quests. Only exported checklists use the display index.
  if (data.schemaVersion === 1) {
    const valid = new Set(index)
    if (!valid.has(retiredQuestId)) data.ids = data.ids.filter((id) => id !== retiredQuestId)
    if (data.ids.some((id) => !valid.has(id))) throw Error('Invalid quest IDs')
  }
  return data
}

export function encodeQuestShare(data: QuestArchive, index: number[]) {
  const completed = new Set(data.ids)
  return (
    uint(BigInt(index.length)) +
    encodeSelection(
      data.uid,
      index.map((id) => completed.has(id)),
    )
  )
}
export function decodeQuestShare(token: string, index: number[]): QuestArchive {
  const share = parseShareToken(token)
  if (share?.version !== '1') throw Error('Invalid quest share version')
  const reader = shareReader(share.payload)
  const size = Number(reader.readUint())
  const previous = size === 500 && index.length === 499 && !index.includes(retiredQuestId)
  if (!previous && size !== index.length) throw Error('Unknown quest index')
  const { uid, completed } = reader.selection((dynamic) => {
    if (dynamic) throw Error('Invalid quest flags')
    return previous ? [...index, retiredQuestId].sort((a, b) => a - b) : index
  })
  if (previous) completed.delete(retiredQuestId)
  return { schemaVersion: 1, kind: 'quest-progress', uid, ids: [...completed] }
}
