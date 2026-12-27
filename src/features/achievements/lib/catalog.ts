import catalogUrl from '#root/data/build/achievement-catalog.json?url'
import catalogMetadata from '#root/data/build/catalog-resource.json' with { type: 'json' }
import exclusions from '#root/data/build/catalog-exclusions.json' with { type: 'json' }
import groups from '#src/data/achievement-exclusive-groups.json' with { type: 'json' }
import { parseAccount } from './account.ts'
import { cacheCatalog, readCachedCatalog } from './archives.ts'
import { parseAccountView, type Achievement } from './data.ts'
import { parseCatalog, type AchievementCatalog } from './model.ts'
import type { ExclusionReason } from './exclusions.ts'
import { tr } from '#src/i18n/index.ts'

export type ExcludedCatalogAchievement = Pick<Achievement, 'id' | 'texts'> & {
  reason: ExclusionReason
}

export const exclusiveAchievementGroups: readonly (readonly number[])[] = groups
export const catalogExclusions: readonly ExcludedCatalogAchievement[] =
  exclusions as ExcludedCatalogAchievement[]

let catalog: AchievementCatalog | undefined
let pending: Promise<AchievementCatalog> | undefined

export function getLoadedCatalog() {
  return catalog
}

export function loadCatalog(): Promise<AchievementCatalog> {
  if (catalog) return Promise.resolve(catalog)
  return (pending ??= fetchCatalog().then(
    (data) => {
      catalog = data
      return data
    },
    (error: unknown) => {
      pending = undefined
      throw error
    },
  ))
}

async function fetchCatalog() {
  const version = catalogMetadata.sourceSha256
  const cached = await readCachedCatalog(version)
  if (cached) return cached
  const response = await fetch(catalogUrl)
  if (!response.ok) throw new Error(tr('ui.noExport'))
  const input = await response.json().catch((cause: unknown) => {
    throw new Error(tr('ui.noExport'), { cause })
  })
  const data = parseCatalog(input)
  void cacheCatalog(version, data)
  return data
}

export async function loadAccount(input: unknown) {
  const account = parseAccount(input)
  return parseAccountView(account, await loadCatalog())
}
