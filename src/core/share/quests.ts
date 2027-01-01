import { parseShareToken } from '#src/core/share/link.ts'
import { encodeSelection, shareReader, uint } from '#src/core/share/selection.ts'
import { retiredQuestId, type QuestArchive } from '#src/core/accounts/quests.ts'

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
