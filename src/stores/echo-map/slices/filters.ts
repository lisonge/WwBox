import { clearRoute } from './transitions.ts'
import type { ExplorerSlice, FilterSlice } from './types.ts'

export const createFilterSlice: ExplorerSlice<FilterSlice> = (set, get) => ({
  search: '',
  setSearch(search) {
    set({ search })
  },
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
    set({ costs: costs.includes(cost) ? costs.filter((c) => c !== cost) : [...costs, cost] })
  },
  resetFilters() {
    set({ ...clearRoute(), sonatas: [], costs: [], echoes: [], search: '' })
  },
})
