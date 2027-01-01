import { createShareDialog } from '../share-link.ts'
import { getLoadedCatalog } from '#src/core/catalog/achievements.ts'
import { encodeV1 } from '#src/core/share/achievements.ts'
import { useViewerStore } from './viewer.ts'

export const useAchievementShare = createShareDialog(
  '/achievement',
  () => {
    const { data } = useViewerStore.getState()
    const catalog = getLoadedCatalog()
    if (data && catalog) return encodeV1(catalog, data)
  },
  'ui.shareInvalid',
)
