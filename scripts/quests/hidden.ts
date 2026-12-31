import type { Drop, QuestNode, QuestRow } from './collect.ts'

type Step = QuestNode['Data']
type Evidence = {
  drops: Map<number, Drop['DropPreview']>
  firstWins: Set<number>
  rewardChests: Set<string>
  overlap: boolean
  description?: string | null
}

// A completed quest ID can represent a single payout, but can't identify
// which optional branch paid out or how many individual commissions were turned in.
export function hiddenQuest(
  q: QuestRow['Data'],
  steps: Step[],
  { drops, firstWins, rewardChests, overlap, description }: Evidence,
): { node?: Step } | undefined {
  if (
    !['System', 'Interact'].includes(q.DistributeType) ||
    !steps.some((s) => s.Type === 'QuestSucceed')
  )
    return
  const preview = (id?: number) => drops.get(id ?? 0)?.filter((p) => p.Value > 0) ?? []
  const main = preview(q.RewardId)
  if (main.some((p) => p.Key === 3)) return {}

  const paid = steps.filter((s) => preview(s.RewardId).length)
  if (paid.length) {
    if (paid.length !== 1 || main.length) return
    const [node] = paid
    const root = steps.find((s) => s.ParentNodeId === 0)
    if (root?.Type !== 'Sequence' || node.ParentNodeId !== root.Id) return
    const c = node.Condition
    const stars = preview(node.RewardId).some((p) => p.Key === 3)
    // Global choice flags can settle mutually exclusive outcomes on separate IDs.
    if (steps.some((s) => s.Condition?.Type === 'CompareVar')) return
    if (c?.Type === 'DoInteract') {
      const dialogues = steps.filter(
        (s) => s.ParentNodeId === root.Id && s.Condition?.Type === 'DoInteract',
      )
      if (stars || (dialogues.length >= 2 && /^完成.*任务「/.test(description ?? '')))
        return { node }
    }
    const checks = c?.Condition?.Conditions ?? []
    if (
      stars &&
      checks.length > 1 &&
      checks.every((x) => x.Type === 'CheckLevelPlayState' && x.State === 2)
    )
      return { node }
    return
  }

  // Unlocking chests and permanent challenge first wins is an independent goal.
  // Their loot is not a direct quest reward.
  if (overlap) return
  const interactions = steps.filter((s) => s.Condition?.Type === 'DoInteract')
  if (
    interactions.length >= 2 &&
    interactions.some((s) =>
      s.FinishActions?.some(
        ({ Name, Params }) =>
          Name === 'SetEntityVisible' &&
          Params.Visible &&
          Params.EntityIds?.some((id) => rewardChests.has('e_' + q.DungeonId + '_' + id)),
      ),
    )
  )
    return {}
  if (
    q.DistributeType === 'Interact' &&
    steps.some((s) => {
      const target = s.TrackTarget?.TrackType
      return (
        s.Condition?.Type === 'FinishBvbChallenge' &&
        s.TidTip &&
        (target?.Locations?.length || target?.EntityIds?.length) &&
        firstWins.has(s.Condition.BvbChallengeId!)
      )
    })
  )
    return {}
}

// Most couriers share an NPC name. Distinguish repeated encounters at the
// same location by the required action, without exposing internal numbering.
export function courierLabels(
  rows: QuestRow[],
  steps: Map<number, Step[]>,
  entities: Map<string, { name?: string; area?: string }>,
) {
  const labels = new Map<number, string[]>()
  for (const { Data: q } of rows) {
    const nodes = steps.get(q.Id)!
    const npc = nodes
      .filter((s) => s.RewardId)
      .flatMap((s) => s.Condition?.AddOptions ?? [])
      .find((o) => o.Option.Type.Flow?.FlowListName === '剧情_剧情_吱吱物流')
    if (!npc) continue
    const person = entities.get('e_' + q.DungeonId + '_' + npc.EntityId)
    const area = person?.area ?? q.Reference?.map((k) => entities.get(k)?.area).find(Boolean)
    if (!person?.name || !area) throw Error('Missing courier name or area: ' + q.Id)
    labels.set(q.Id, ['Speaker_701288_Name', person.name, area])
  }
  const locations = new Map<string, number>()
  for (const keys of labels.values())
    locations.set(keys.join('/'), (locations.get(keys.join('/')) ?? 0) + 1)
  for (const [id, keys] of labels) {
    if (locations.get(keys.join('/')) === 1) continue
    const types = steps.get(id)!.map((s) => s.Condition?.Type)
    if (types.includes('HandInItems')) keys.push('PrefabTextItem_553145660_Text')
    else if (types.includes('Kill')) keys.push('Quest_111000002_ChildQuestTip_899_22')
    else if (types.filter((t) => t === 'DoInteract').length > 1) keys.push('MenuConfig_34_Name')
  }
  return labels
}

export function hiddenTitle(
  descriptions: Record<string, { description: string | null }> | undefined,
  language: string,
  labels?: (string | null)[],
) {
  if (labels) return labels.every(Boolean) ? labels.join(' · ').replace(/[.。]$/, '') : null
  const description = descriptions?.[language].description
  if (!description) return null
  // Game achievement descriptions quote quest titles in each content language.
  // An objective without a title (e.g. helping Ryder) is usable as a search term.
  if (!/^完成.*「/.test(descriptions['zh-Hans'].description ?? ''))
    return description.replace(/[.。](?=["”]?$)/, '')
  return (
    /[「„«"]([^」“»"]+)[」“»"]/
      .exec(description)?.[1]
      .trim()
      .replace(/[.。]$/, '') ?? null
  )
}
