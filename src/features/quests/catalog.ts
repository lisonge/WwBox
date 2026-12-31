import type { QuestCatalog } from '#root/build/quest-catalog.ts'
import catalogUrl from '#root/data/build/quest-catalog.json?url'
import catalogMetadata from '#root/data/build/catalog-resource.json' with { type: 'json' }
import { createProgressCatalog } from '#src/lib/progress-catalog.ts'

export const { load: loadQuestCatalog } = createProgressCatalog({
  key: 'quest-catalog',
  version: catalogMetadata.questSha256,
  format: 1,
  url: catalogUrl,
  parse(input) {
    const catalog = input as QuestCatalog
    return { ...catalog, index: catalog.quests.map((q) => q.id) }
  },
  errorKey: 'ui.readError',
})
