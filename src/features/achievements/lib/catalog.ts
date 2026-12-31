import catalogUrl from '#root/data/build/achievement-catalog.json?url'
import catalogMetadata from '#root/data/build/catalog-resource.json' with { type: 'json' }
import { createProgressCatalog } from '#src/lib/progress-catalog.ts'
import { parseAccount } from './account.ts'
import { createAchievementView, parseCatalog } from './model.ts'

export const { load: loadCatalog, get: getLoadedCatalog } = createProgressCatalog({
  key: 'catalog',
  version: catalogMetadata.sourceSha256,
  format: 2,
  url: catalogUrl,
  parse: parseCatalog,
  errorKey: 'ui.readError',
})

export async function loadAccount(input: unknown) {
  const account = parseAccount(input)
  return createAchievementView(await loadCatalog(), account)
}
