import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { initialSession } from '#src/features/echo-map/domain/session.ts'
import { createFilterSlice } from './slices/filters.ts'
import { createFloorSlice } from './slices/floor.ts'
import { createNavigationSlice } from './slices/navigation.ts'
import { createRouteSlice } from './slices/route.ts'
import { createSessionSlice } from './slices/session.ts'
import type { Explorer } from './slices/types.ts'

export { isCompactMap } from './slices/session.ts'

export const useExplorer = create<Explorer>()(
  subscribeWithSelector((...args) => ({
    ...initialSession,
    ...createSessionSlice(...args),
    ...createNavigationSlice(...args),
    ...createFloorSlice(...args),
    ...createFilterSlice(...args),
    ...createRouteSlice(...args),
  })),
)
