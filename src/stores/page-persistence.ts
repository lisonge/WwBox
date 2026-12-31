import { create, type StateCreator, type StoreApi } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { z } from 'zod'
import { persist, type PersistOptions } from 'zustand/middleware'
import { shallow } from 'zustand/vanilla/shallow'

export function pagePersistence<S, V extends object = Partial<S>>(
  page: string,
  schema: z.ZodType<V>,
  select: (state: S) => V,
): PersistOptions<S, V> {
  let previous: V
  return {
    name: 'wwbox-view-' + page,
    partialize: select,
    merge(saved, current) {
      const parsed = schema.safeParse(saved)
      const state = parsed.success ? { ...current, ...parsed.data } : current
      previous = select(state)
      return state
    },
    storage: {
      getItem(name) {
        try {
          return JSON.parse(localStorage.getItem(name) ?? 'null')
        } catch {
          return null
        }
      },
      setItem(name, value) {
        // Zustand calls storage even for changes to runtime-only fields.
        if (shallow(previous, value.state)) return
        previous = value.state
        try {
          localStorage.setItem(name, JSON.stringify(value))
        } catch {
          // The in-memory view still works when storage is unavailable.
        }
      },
      removeItem(name) {
        localStorage.removeItem(name)
      },
    },
  }
}

export const archiveLayoutSchema = z.object({
  sidebar: z
    .object({ width: z.number(), viewportWidth: z.number(), screenWidth: z.number() })
    .nullable(),
  sidebarScrollTop: z.number().nonnegative(),
  listPosition: z
    .object({
      account: z.string(),
      key: z.union([z.string(), z.number()]),
      offset: z.number(),
    })
    .nullable(),
})

export type ArchiveLayout = z.infer<typeof archiveLayoutSchema>
export const initialLayout: ArchiveLayout = {
  sidebar: null,
  sidebarScrollTop: 0,
  listPosition: null,
}

export interface ArchivePage {
  view: ArchiveLayout
  activeKey: string
  revision: number
  saveLayout(patch: Partial<ArchiveLayout>): void
}

export type ArchiveStore = Pick<StoreApi<ArchivePage>, 'getState' | 'getInitialState' | 'subscribe'>

export function createArchiveStore<S extends ArchivePage>(
  page: string,
  schema: z.ZodType<S['view']>,
  initialize: StateCreator<S, [['zustand/immer', never]]>,
) {
  const options = pagePersistence<S, Pick<S, 'view'>>(
    page,
    z.object({ view: schema }),
    ({ view }) => ({ view }),
  )
  return create<S>()(persist(immer(initialize), options))
}
