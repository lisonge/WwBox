import type { QuestRow } from './collect.ts'
import type { PermanentGroup } from './permanent.ts'

type SourceQuest = {
  id: number
  typeId: number
  version: string
  key: string
  texts: Record<string, { title: string | null }>
  conditions: NonNullable<QuestRow['Data']['ProvideType']['Conditions']>
}
type Relations = {
  series?: 'couriers' | 'stories' | 'bounty'
  pre?: number[]
  stepPre?: number[]
}
type Block = number | { type: 'stages' | 'related'; ids: number[] }
const versions = new Intl.Collator('en', { numeric: true })
const storyPrefix = '古今多少故事·'

function prerequisites(
  group: PermanentGroup,
  byId: Map<number, SourceQuest>,
  owner: Map<number, number>,
) {
  const pre = new Set<number>()
  const stepPre = new Set<number>()
  for (const id of [...group.requiredIds, ...group.alternativeIds.slice(0, 1)]) {
    for (const condition of byId.get(id)!.conditions) {
      let source = condition
      // A hidden trigger can sit between two visible quests. Only its completion
      // implies its prerequisite. A reference to an intermediate step can be
      // part of a round trip (e.g. unlocking and then submitting commissions).
      if (condition.PreQuest && !owner.has(condition.PreQuest)) {
        const trigger = byId.get(condition.PreQuest)!
        if (trigger.typeId !== 11 || trigger.conditions.length !== 1) continue
        source = trigger.conditions[0]
        const upstream = source.PreQuest ?? source.PreChildQuest?.QuestId
        if (!upstream || byId.get(upstream)?.typeId !== byId.get(group.id)!.typeId) continue
      }
      const target = source.PreQuest ?? source.PreChildQuest?.QuestId
      const parent = target && owner.get(target)
      if (!parent || parent === group.id) continue
      if (source.PreChildQuest) stepPre.add(parent)
      else pre.add(parent)
    }
  }
  for (const id of pre) stepPre.delete(id)
  return {
    pre: pre.size ? [...pre] : undefined,
    stepPre: stepPre.size ? [...stepPre] : undefined,
  }
}

// Keep the first occurrence of each key, including numeric keys.
function groupBy<T>(items: T[], key: (item: T) => string | number) {
  const groups = new Map<string | number, T[]>()
  for (const item of items) {
    const id = key(item)
    const group = groups.get(id)
    if (group) group.push(item)
    else groups.set(id, [item])
  }
  return [...groups.values()]
}

export function collectQuestOrder(
  groups: PermanentGroup[],
  byId: Map<number, SourceQuest>,
  couriers: Map<number, string[]>,
  areaOrder: Map<string | null, number>,
) {
  const owner = new Map<number, number>()
  for (const g of groups)
    for (const id of [...g.requiredIds, ...g.alternativeIds]) owner.set(id, g.id)
  const commissions = (byId.get(303750002)?.conditions ?? []).flatMap((c) =>
    c.PreChildQuest ? [c.PreChildQuest.QuestId] : [],
  )
  const relations = new Map<number, Relations>()
  for (const g of groups) {
    const q = byId.get(g.id)!
    const series = couriers.has(q.id)
      ? 'couriers'
      : q.texts['zh-Hans'].title?.startsWith(storyPrefix)
        ? 'stories'
        : q.id === 303000000 || commissions.includes(q.id)
          ? 'bounty'
          : undefined
    relations.set(q.id, { series, ...prerequisites(g, byId, owner) })
  }
  const displayOrder: Record<number, Block[]> = {}
  const blocks = questBlocks(byId, relations)
  // Independent series occupy their first ID's position within each release.
  // The gameplay number in the internal key is a display hint, never an edge.
  const batches = groupBy(blocks, ({ first: q, block }) => {
    if (typeof block !== 'number') return q.id
    const title = q.texts['zh-Hans'].title!
    const series = relations.get(q.id)!.series
    const prefix = q.typeId + '/' + q.version + '/'
    if (series === 'couriers' || series === 'stories') return prefix + series
    if (roomNumber(q) && title.includes('·')) return prefix + title.split('·')[0]
    return q.id
  })
  for (const batch of batches) {
    const { first, block } = batch[0]
    const section = (displayOrder[first.typeId] ??= [])
    if (batch.length === 1) {
      section.push(block)
      continue
    }
    const quests = batch.map((entry) => entry.first)
    const series = relations.get(first.id)!.series
    if (series === 'couriers') {
      // Use NPC and area text keys in first-ID order, independent of language.
      for (const person of groupBy(quests, (q) => couriers.get(q.id)![1]))
        for (const area of groupBy(person, (q) => couriers.get(q.id)![2]))
          section.push(...area.map((q) => q.id))
    } else {
      const rank = (q: SourceQuest) =>
        series === 'stories'
          ? (areaOrder.get(q.texts['zh-Hans'].title!.slice(storyPrefix.length)) ?? Infinity)
          : roomNumber(q)
      quests.sort((a, b) => rank(a) - rank(b) || a.id - b.id)
      section.push(...quests.map((q) => q.id))
    }
  }
  return { relations, displayOrder }
}

function roomNumber(q: SourceQuest) {
  return Number(/_(\d{2})_/.exec(q.key)?.[1])
}

function questBlocks(byId: Map<number, SourceQuest>, relations: Map<number, Relations>) {
  const nodes = new Map<number, { before: number[]; after: number[] }>()
  for (const id of relations.keys())
    if (byId.get(id)!.typeId !== 1) nodes.set(id, { before: [], after: [] })
  for (const [id, node] of nodes) {
    const { series, pre, stepPre } = relations.get(id)!
    for (const parent of [...(pre ?? []), ...(stepPre ?? [])]) {
      if (
        byId.get(parent)!.typeId !== byId.get(id)!.typeId ||
        relations.get(parent)!.series !== series
      )
        continue
      node.before.push(parent)
      nodes.get(parent)!.after.push(id)
    }
  }

  const visited = new Set<number>()
  const blocks: { first: SourceQuest; block: Block }[] = []
  const compareRelease = (a: number, b: number) =>
    versions.compare(byId.get(a)!.version, byId.get(b)!.version)
  for (const id of nodes.keys()) {
    if (visited.has(id)) continue
    const ids = new Set([id])
    let branched = false
    for (const member of ids) {
      visited.add(member)
      const { before, after } = nodes.get(member)!
      if (before.length > 1 || after.length > 1) branched = true
      for (const neighbor of [...before, ...after]) ids.add(neighbor)
    }
    const members: number[] = []
    const ready = [...ids].filter((i) => !nodes.get(i)!.before.length).sort((a, b) => a - b)
    while (ready.length) {
      ready.sort(compareRelease)
      const next = ready.shift()!
      members.push(next)
      ids.delete(next)
      // Within a release, finish the current path before its siblings.
      ready.unshift(
        ...nodes.get(next)!.after.filter((i) => nodes.get(i)!.before.every((p) => !ids.has(p))),
      )
    }
    if (ids.size) throw Error('Circular quest prerequisites: ' + [...ids].join(', '))
    const block: Block =
      members.length === 1 ? id : { type: branched ? 'related' : 'stages', ids: members }
    blocks.push({ first: byId.get(members[0])!, block })
  }

  return blocks.sort(({ first: a }, { first: b }) => compareRelease(a.id, b.id) || a.id - b.id)
}
