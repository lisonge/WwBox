import type { Quest, QuestCatalog } from '#root/build/quest-catalog.ts'

export type QuestChain = { type: 'stages' | 'related'; members: Quest[] }

const parents = (q: Quest) => (q.stepPre ? [...q.pre, ...q.stepPre] : q.pre)

type Segment = { up: boolean; down: boolean }
export type QuestLine = Segment & {
  branch?: Segment & { tick: boolean }
  drawn: number[]
}

// Only connect actual dependencies. In particular, searching or hiding a
// completed middle step must not create a new edge between its neighbors.
function connect(members: Quest[], lines: Map<number, QuestLine>, branched: boolean) {
  const rows = members.map((q, i) => {
    const line: QuestLine = {
      up: i > 0 && parents(q).includes(members[i - 1].id),
      down: i + 1 < members.length && parents(members[i + 1]).includes(q.id),
      drawn: [],
    }
    if (line.up) line.drawn.push(members[i - 1].id)
    lines.set(q.id, line)
    return line
  })
  if (!branched) return

  // Split into consecutive paths at forks, joins and gaps. Parallel paths
  // can share a rail if their common parent or child is next to the block.
  const paths: { start: number; end: number }[] = []
  const positions = new Map(members.map((q, i) => [q.id, i]))
  const before = members.map((q) =>
    parents(q)
      .map((id) => positions.get(id))
      .filter((i) => i !== undefined),
  )
  const after = members.map((): number[] => [])
  for (const [i, indices] of before.entries()) for (const p of indices) after[p].push(i)
  for (const [i, row] of rows.entries()) {
    const last = paths.at(-1)
    if (last && row.up && before[i].length === 1 && after[i - 1].length === 1) last.end = i
    else paths.push({ start: i, end: i })
  }
  for (let i = 0; i < paths.length; i++) {
    const start = paths[i].start
    const fork = rows[start].up
    const join = after[paths[i].end][0]
    let j = i
    while (j + 1 < paths.length) {
      const next = paths[j + 1]
      const parallel = fork
        ? before[next.start].includes(start - 1)
        : join !== undefined && after[next.end].includes(join)
      if (!parallel) break
      j++
    }
    if (j === i) continue
    const end = paths[j].end
    const peers = paths.slice(i, j + 1)
    const merge = rows[end].down && peers.every((p) => after[p.end].includes(end + 1))
    if (!merge && (!fork || rows[end].down)) continue
    const top = fork ? start - 1 : paths[i].end
    const bottom = merge ? end + 1 : paths[j].start
    for (const path of peers) {
      if (fork && path.start !== start) rows[path.start].drawn.push(members[start - 1].id)
      if (merge && path.end !== end) rows[end + 1].drawn.push(members[path.end].id)
      for (let k = path.start; k <= path.end; k++) {
        rows[k].branch = {
          up: k > top && k <= bottom,
          down: k >= top && k < bottom,
          tick: (fork && k === path.start) || (merge && k === path.end),
        }
        rows[k].up = k > path.start
        rows[k].down = k < path.end
      }
    }
    i = j
  }
}

export function orderQuests(catalog: QuestCatalog, visible: Set<number>, kindOrder: number[]) {
  const sections = new Map<number, Quest[]>()
  const chains = new Map<number, QuestChain>()
  const lines = new Map<number, QuestLine>()
  const byId = new Map(catalog.quests.map((q) => [q.id, q]))
  const select = (ids: number[]) => ids.filter((id) => visible.has(id)).map((id) => byId.get(id)!)
  // Only remove rows from the collected order. A hidden first quest must
  // never cause the rest of its chain to move to another release.
  for (const kind of kindOrder) {
    if (kind === 1) {
      const story = select(catalog.storyOrder)
      if (story.length) {
        sections.set(kind, story)
        connect(story, lines, false)
      }
      continue
    }
    const items: Quest[] = []
    for (const block of catalog.displayOrder[kind]) {
      if (typeof block === 'number') {
        if (visible.has(block)) items.push(byId.get(block)!)
        continue
      }
      const members = select(block.ids)
      items.push(...members)
      if (members.length < 2) continue
      const chain = { type: block.type, members }
      for (const member of members) chains.set(member.id, chain)
      connect(members, lines, block.type === 'related')
    }
    if (items.length) sections.set(kind, items)
  }
  return { sections, chains, lines }
}
