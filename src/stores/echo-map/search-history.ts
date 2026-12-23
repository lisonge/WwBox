import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface History {
  entries: string[]
  record: (text: string) => void
  remove: (text: string) => void
}
export const useEchoHistory = create<History>()(
  persist(
    (set) => ({
      entries: [],
      record(text) {
        const term = text.trim()
        if (term)
          set((s) => ({
            entries: [term, ...s.entries.filter((e) => e !== term)].slice(0, 20),
          }))
      },
      remove(text) {
        set((s) => ({ entries: s.entries.filter((e) => e !== text) }))
      },
    }),
    { name: 'wwbox-map-search' },
  ),
)
