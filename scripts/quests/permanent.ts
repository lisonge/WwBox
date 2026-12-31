// Player-facing grouping is separate from the source rows. Never merge by translated title.
const parts = [
  [140000004, 102000000, 140800000],
  [122000008, 122000009, 122000010, 122000011],
  [114000028, 114000030],
  [140000011, 114000029],
  [125000125, 125000126],
  [880000038, 880700011],
  [159900015, 159900023],
  [161000000, 161000001, 161000002],
  [161750000, 161750001, 161750002],
  [147000002, 172000001, 172000000, 147000005, 150000000, 172000003, 171000004],
  [133000011, 133850000, 133850003, 133850004],
  [176800001, 176800002],
  [311000001, 311000002],
  [320750000, 320750001],
  [915000001, 915000003, 915000004],
  [936000002, 155000002, 155000003],
  [690000001, 114000031, 114000032],
  [120000000, 120700001],
  [159000000, 159000001],
  [192700008, 192700019],
  [242700002, 242700000],
  [157700000, 157700001, 157700005],
  [880000045, 189000006, 192750000],
  [189000005, 192000006],
  [194800000, 194800002, 194800003, 194800007, 194800008, 194800009],
  [173000000, 936000005, 936000003, 915000005],
  [199000000, 180000000, 199750000, 191750000],
  [886000002, 168000003],
  [181000000, 119000001],
  [120000002, 159000002, 263000000, 277000001],
  [178000000, 178000005],
  [303000000, 303750002],
]

// Every required ID and, if present, one alternative are needed for completion.
const grouped = [
  ...parts.map((requiredIds) => ({ requiredIds, alternativeIds: [] as number[] })),
  { requiredIds: [], alternativeIds: [189700001, 181700012, 181700013] }, // 捕影捉风
  { requiredIds: [], alternativeIds: [263750001, 263750002] }, // 归期未有期（一）
  { requiredIds: [239850000], alternativeIds: [256850001, 256850002] }, // 心影映花
]

// Permanent event continuations without a direct activity or guide link.
const continuations = new Set([
  880000036, 880000037, 880000038, 880000039, 880700011, 221800001, 221800002, 320750001, 165000006,
  318850000, 192700019, 192700021, 194800007, 194800008, 194800009, 237700000, 298750002, 168000002,
  165800003, 165800008, 165800024, 165800014, 165800015, 165800016, 165800017, 165800018, 165800019,
])
// Test, event-only, control and unverified records with ordinary quest types.
const excluded = new Set([
  300000006, 168700004, 139700005, 221750001, 167900020, 152750007, 152750008, 167900017, 162700005,
  139800002, 162700000, 162700001, 320800013, 880000015, 171750003, 186750001,
])

type Quest = {
  id: number
  typeId: number
  hidden: boolean
  distributeType: string
  activityId: number | null
  treeNodeIds: number[]
  texts: Record<string, { title: string | null }>
  conditions: { Type: string; OpenType?: string }[]
}
export type Activity = {
  Id: number
  OpenType: number
  PermanentSort: number
  PreShowGuideQuest?: number[]
}
export type PermanentGroup = {
  id: number
  requiredIds: number[]
  alternativeIds: number[]
}

export function permanentGroups(quests: Quest[], activities: Activity[], hiddenIds: Set<number>) {
  const permanent = activities.filter((a) => a.OpenType > 0 && a.PermanentSort >= 0)
  const activityIds = new Set(permanent.map((a) => a.Id))
  const guides = new Set(permanent.flatMap((a) => a.PreShowGuideQuest ?? []))
  const selected = quests.filter((q) => {
    const { id, typeId, distributeType } = q
    if (
      excluded.has(id) ||
      distributeType === 'Daily' ||
      q.conditions.some((c) => c.Type === 'OpenDate' && c.OpenType === 'InTimeRange')
    )
      return false
    const title = q.texts['zh-Hans'].title
    if (!title || /^(test|dnt)/i.test(title)) return false
    if (typeId === 11) return distributeType !== 'Passive' && hiddenIds.has(id)
    if (q.hidden) return false
    switch (typeId) {
      case 1:
        return q.treeNodeIds.length > 0
      case 2:
        return distributeType !== 'Passive' && distributeType !== 'Activity'
      case 7:
      case 9:
        return distributeType !== 'Passive'
      case 10:
        return (
          continuations.has(id) ||
          guides.has(id) ||
          (q.activityId !== null && activityIds.has(q.activityId))
        )
      default:
        return [3, 16, 17].includes(typeId)
    }
  })
  const remaining = new Set(selected.map((q) => q.id))
  for (const g of grouped)
    for (const id of [...g.requiredIds, ...g.alternativeIds]) {
      if (!remaining.delete(id)) throw Error('Missing or overlapping permanent quest: ' + id)
    }
  const groups: PermanentGroup[] = grouped.map(({ requiredIds, alternativeIds }) => ({
    id: requiredIds[0] ?? alternativeIds[0],
    requiredIds,
    alternativeIds,
  }))
  for (const id of remaining) groups.push({ id, requiredIds: [id], alternativeIds: [] })
  return groups.sort((a, b) => a.id - b.id)
}
