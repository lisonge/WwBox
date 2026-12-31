import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { buildAchievementCatalog, readCatalog, type Catalog } from '#root/build/public-catalog.ts'
import { createAchievementView } from '#src/features/achievements/lib/model.ts'
import { gameVersions, shareIds } from '#src/features/achievements/share/v1.ts'
import { buildQuestCatalog } from '#root/build/quest-catalog.ts'

export function validateCatalog(source: Catalog) {
  const catalog = buildAchievementCatalog(source)
  const groups = new Map<number, number[]>()
  for (const { id, exclusiveGroupId: group } of catalog.achievements) {
    if (group !== undefined) groups.set(group, [...(groups.get(group) ?? []), id])
  }
  for (const [group, ids] of groups)
    if (ids.length < 2 || Math.min(...ids) !== group)
      throw new Error('Invalid exclusive achievement group ' + group)
  const included = new Set(createAchievementView(catalog).achievements.map((item) => item.id))
  const index = shareIds(catalog, gameVersions(catalog).at(-1)!, false)
  if (
    index.some((id) => !included.delete(id)) ||
    included.size ||
    !catalog.achievements.some((item) => item.id === 400205 && item.version)
  )
    throw new Error('Achievement share index does not match the public catalog')
  return catalog
}

export async function generateCatalogData() {
  const source = await readCatalog()
  const catalog = validateCatalog(source)
  const destination = new URL('../data/build/', import.meta.url)
  await mkdir(destination, { recursive: true })
  const quests = JSON.stringify(await buildQuestCatalog(source))
  await writeFile(new URL('quest-catalog.json', destination), quests)
  const questSha256 = createHash('sha256').update(quests).digest('hex')
  const json = JSON.stringify(catalog)
  const sourceSha256 = createHash('sha256').update(json).digest('hex')
  await writeFile(new URL('achievement-catalog.json', destination), json)
  await writeFile(
    new URL('catalog-resource.json', destination),
    JSON.stringify({ sourceSha256, questSha256 }, null, 2) + '\n',
  )
}

if (import.meta.main) await generateCatalogData()
