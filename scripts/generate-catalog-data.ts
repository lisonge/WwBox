import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import groups from '#src/data/achievement-exclusive-groups.json' with { type: 'json' }
import { buildAchievementCatalog, readCatalog } from '#root/build/public-catalog.ts'
import { createCatalogAchievement } from '#src/features/achievements/lib/model.ts'
import { exclusionReason } from '#src/features/achievements/lib/exclusions.ts'
import { currentGameVersion, shareIds } from '#src/features/achievements/share/v1.ts'

export async function generateCatalogData() {
  const catalog = buildAchievementCatalog(await readCatalog())
  const ids = new Set(catalog.achievements.map(({ id }) => id))
  const seen = new Set<number>()
  for (const group of z.array(z.array(z.number().int().positive()).min(2)).parse(groups)) {
    for (const id of group) {
      if (!ids.has(id)) throw new Error(`Unknown exclusive achievement ID ${id}`)
      if (seen.has(id)) throw new Error(`Duplicate exclusive achievement ID ${id}`)
      seen.add(id)
    }
  }
  const exclusions = catalog.achievements.flatMap((item) => {
    const reason = item.inMainMenu ? exclusionReason(createCatalogAchievement(item)) : null
    return reason ? [{ id: item.id, texts: item.texts, reason }] : []
  })
  const destination = new URL(import.meta.resolve('#src/data/catalog-exclusions.json'))
  const included = new Set(
    catalog.achievements.filter((item) => item.inMainMenu).map((item) => item.id),
  )
  for (const { id } of exclusions) included.delete(id)
  const index = shareIds(currentGameVersion, false)
  if (index.some((id) => !included.delete(id)) || included.size || !ids.has(400205))
    throw new Error('Achievement share index does not match the public catalog')
  await mkdir(new URL('.', destination), { recursive: true })
  await writeFile(destination, JSON.stringify(exclusions, null, 2) + '\n')
  const json = JSON.stringify(catalog)
  const sourceSha256 = createHash('sha256').update(json).digest('hex')
  const resource = new URL('../public/achievement-catalog.json', import.meta.url)
  await mkdir(new URL('.', resource), { recursive: true })
  await writeFile(resource, json)
  await writeFile(
    new URL('../src/data/catalog-resource.json', import.meta.url),
    JSON.stringify({ url: '/achievement-catalog.json', sourceSha256 }, null, 2) + '\n',
  )
}

if (import.meta.main) await generateCatalogData()
