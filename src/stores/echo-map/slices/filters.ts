import { clearRoute } from './transitions.ts'
import type { ExplorerSlice, FilterSlice } from './types.ts'

export const createFilterSlice: ExplorerSlice<FilterSlice> = (set, get) => ({
  toggleEchoes(ids, checked) {
    const { echoes } = get()
    const selected = new Set(echoes)
    for (const id of ids) {
      if (checked) selected.add(id)
      else selected.delete(id)
    }
    if (selected.size === echoes.length) return
    set({ ...clearRoute(), echoes: [...selected] })
  },
  toggleCost(cost) {
    const { costs } = get()
    set({
      listScrollTop: 0,
      costs: costs.includes(cost) ? costs.filter((c) => c !== cost) : [...costs, cost],
    })
  },
  resetFilters() {
    set({ ...clearRoute(), listScrollTop: 0, sonatas: [], costs: [], echoes: [] })
  },
})
