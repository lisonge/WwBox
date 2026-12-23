import type { MapDataset } from './types.ts'

const indexes = new WeakMap<MapDataset, ReturnType<typeof buildPointIndex>>()

function byState<T extends { stateId: number }>(items: readonly T[]) {
  const groups = new Map<number, T[]>()
  for (const item of items) {
    const group = groups.get(item.stateId)
    if (group) group.push(item)
    else groups.set(item.stateId, [item])
  }
  return (stateId: number): readonly T[] => groups.get(stateId) ?? []
}

function buildPointIndex(data: MapDataset) {
  const points = [...data.echoLocations, ...data.navigationPoints]
  const positions = new Map(points.map((p, i) => [p.id, i]))
  return {
    echoes: new Map(data.echoes.map((e) => [e.id, e])),
    locationsOn: byState(data.echoLocations),
    navigationOn: byState(data.navigationPoints),
    labelsOn: byState(data.regionLabels),
    get(id: string) {
      const i = positions.get(id)
      return i === undefined ? undefined : points[i]
    },
    // Preserve dataset order for overlapping markers and ignore synthetic route endpoints.
    select(ids: Iterable<string>) {
      const indices: number[] = []
      for (const id of new Set(ids)) {
        const i = positions.get(id)
        if (i !== undefined) indices.push(i)
      }
      return indices.sort((a, b) => a - b).map((i) => points[i])
    },
  }
}

export function pointIndex(data: MapDataset) {
  let index = indexes.get(data)
  if (!index) {
    index = buildPointIndex(data)
    indexes.set(data, index)
  }
  return index
}
