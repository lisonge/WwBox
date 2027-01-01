import { useMemo } from 'react'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import {
  getAchievementStages,
  getAchievementUnits,
  getExclusiveAchievements,
} from '#src/core/accounts/achievement-view.ts'

export function useViewerCatalog() {
  const data = useViewerStore((state) => state.data)
  const mainItems = useMemo(() => data?.achievements ?? [], [data])
  const stagesById = useMemo(() => getAchievementStages(mainItems), [mainItems])
  const exclusiveById = useMemo(() => getExclusiveAchievements(mainItems), [mainItems])
  const units = useMemo(
    () => getAchievementUnits(mainItems, exclusiveById),
    [mainItems, exclusiveById],
  )

  return { data, mainItems, stagesById, exclusiveById, units }
}

export type ViewerCatalog = ReturnType<typeof useViewerCatalog>
