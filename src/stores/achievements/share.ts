import { createShareDialog } from '../share-link.ts'
import { getLoadedCatalog } from '#src/features/achievements/lib/catalog.ts'
import { encodeV1 } from '#src/features/achievements/share/v1.ts'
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
