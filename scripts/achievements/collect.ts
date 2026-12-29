import { writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { readCatalog, type Catalog } from '#root/build/public-catalog.ts'
import { gameRevision } from '../echo-map/lib/game-source.ts'
import { offline, readGameTable } from '../echo-map/lib/local-resources.ts'
import { validateCatalog } from '../generate-catalog-data.ts'
import { readExclusiveGroups, roleRequirement } from './rules.ts'
import { readResourceVersion, syncResourceVersion } from './version.ts'

type Definition = {
  Id: number
  GroupId: number
  Level: number
  Name: string
  Desc: string
  OverrideDropId: number
  Hidden: boolean
  NextLink: number
}
type Group = { Id: number; Category: number; Sort: number; Enable: boolean; Name: string }
type Category = { Id: number; FunctionType: number; Name: string }
type Drop = { Id: number; DropPreview: { Key: number; Value: number }[] }
type Text = { Id: string; Content: string | null }

async function readTexts(languages: string[], keys: Set<string>) {
  const tables = new Map<string, Map<string, string>>()
  const help: string[] = []
  for (const lang of languages) {
    const table = new Map<string, string>()
    for (const part of ['multi_text', 'multi_text_1sthalf', 'multi_text_2ndhalf']) {
      const rows = await readGameTable<Text>(
        lang + '-' + part,
        'Textmaps/' + lang + '/' + part + '/MultiText.json',
      )
      for (const { Id, Content } of rows) {
        if (!Content) continue
        if (lang === 'zh-Hans' && Id.startsWith('HelpText_')) help.push(Content)
        if (!keys.has(Id)) continue
        if (table.has(Id) && table.get(Id) !== Content)
          throw Error('Conflicting text: ' + lang + ' ' + Id)
        table.set(Id, Content)
      }
    }
    tables.set(lang, table)
  }
  function lookup(title: string, description?: string) {
    return Object.fromEntries(
      languages.map((lang) => {
        const table = tables.get(lang)!
        return [
          lang,
          {
            title: table.get(title) ?? null,
            ...(description !== undefined && { description: table.get(description) ?? null }),
          },
        ]
      }),
    )
  }
  return { lookup, help }
}

function ordered<T extends { id: number }>(previous: { id: number }[], rows: T[]) {
  const rank = new Map(previous.map(({ id }, i) => [id, i]))
  return rows.sort(
    (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.id - b.id,
  )
}

// The game tables have no release field. A known ID can intentionally have no version.
export function versionFor(
  id: number,
  main: boolean,
  history: ReadonlyMap<number, string | null>,
  release: string,
) {
  return history.has(id) ? history.get(id)! : main ? release : null
}

async function collectAchievements(previous: Catalog, gameDataVersion: string) {
  if (previous.schemaVersion !== 2 || !previous.achievements.length)
    throw Error('Missing achievement version history')
  const release = gameDataVersion.split('.').slice(0, 2).join('.')
  const history = new Map(previous.achievements.map((a) => [a.id, a.version]))
  const defs = await readGameTable<Definition>(
    'bin-achievement',
    'BinData/achievement/achievement.json',
  )
  const groupRows = await readGameTable<Group>(
    'bin-achievementgroup',
    'BinData/achievement/achievementgroup.json',
  )
  const categoryRows = await readGameTable<Category>(
    'bin-achievementcategory',
    'BinData/achievement/achievementcategory.json',
  )
  const levels = await readGameTable<{ Level: number; DropId: number }>(
    'bin-achievementstarlevel',
    'BinData/achievement/achievementstarlevel.json',
  )
  const packages = await readGameTable<Drop>('bin-droppackage', 'BinData/drop/droppackage.json')
  const ids = new Set(defs.map((a) => a.Id))
  for (const id of history.keys())
    if (!ids.has(id)) throw Error('Missing historical achievement: ' + id)
  const exclusive = await readExclusiveGroups([...ids])
  const { languages } = previous
  const astrite = previous.astriteItem.id
  const itemKey = 'ItemInfo_' + astrite + '_Name'
  const keys = new Set([
    itemKey,
    ...defs.flatMap((a) => [a.Name, a.Desc]),
    ...groupRows.map((g) => g.Name),
    ...categoryRows.map((c) => c.Name),
  ])
  const { lookup, help } = await readTexts(languages, keys)
  const categories = ordered(
    previous.categories,
    categoryRows.map((c) => ({
      id: c.Id,
      functionType: c.FunctionType,
      inMainMenu: c.FunctionType === 1,
      titleKey: c.Name,
      texts: lookup(c.Name),
    })),
  )
  const groups = ordered(
    previous.groups,
    groupRows.map((g) => ({
      id: g.Id,
      categoryId: g.Category,
      sort: g.Sort,
      enabled: g.Enable,
      titleKey: g.Name,
      texts: lookup(g.Name),
    })),
  ).sort((a, b) => a.categoryId - b.categoryId)
  const byGroup = new Map(groups.map((g) => [g.id, g.categoryId]))
  const byCategory = new Map(categories.map((c) => [c.id, c.inMainMenu]))
  const drops = new Map(packages.map((p) => [p.Id, p.DropPreview]))
  const byLevel = new Map(levels.map((l) => [l.Level, l.DropId]))
  const achievements = ordered(
    previous.achievements,
    defs.map((a) => {
      const categoryId = byGroup.get(a.GroupId)
      const inMainMenu = categoryId !== undefined ? byCategory.get(categoryId) : undefined
      const dropId = a.OverrideDropId || byLevel.get(a.Level)
      if (categoryId === undefined || inMainMenu === undefined || !dropId || !drops.has(dropId))
        throw Error('Incomplete achievement definition: ' + a.Id)
      const rewards = drops.get(dropId)!.map((p) => ({ itemId: p.Key, quantity: p.Value }))
      const texts = lookup(a.Name, a.Desc)
      return {
        id: a.Id,
        groupId: a.GroupId,
        categoryId,
        inMainMenu,
        hidden: a.Hidden,
        nextLink: a.NextLink,
        titleKey: a.Name,
        descriptionKey: a.Desc,
        level: a.Level,
        dropId,
        astrite: rewards.find((r) => r.itemId === astrite)?.quantity ?? 0,
        rewards,
        texts,
        version: versionFor(a.Id, inMainMenu, history, release),
        exclusiveGroupId: exclusive.get(a.Id),
        roleRequirement: roleRequirement(texts['zh-Hans'].description ?? '', help),
      }
    }),
  )
  const main = achievements.filter((a) => a.inMainMenu)
  const languageCoverage = languages.map((language) => {
    const missingTitles = main.filter((a) => !a.texts[language].title).map((a) => a.id)
    const missingDescriptions = main.filter((a) => !a.texts[language].description).map((a) => a.id)
    return {
      language,
      available: missingTitles.length < main.length,
      mainTitles: main.length - missingTitles.length,
      mainDescriptions: main.length - missingDescriptions.length,
      mainCount: main.length,
      missingTitles,
      missingDescriptions,
    }
  })
  const source = 'https://github.com/Arikatsu/WutheringWaves_Data/tree/' + gameRevision
  const catalog = {
    schemaVersion: 2,
    gameDataVersion,
    source,
    collectedAt: source === previous.source ? previous.collectedAt : new Date().toISOString(),
    resourceFingerprint: source === previous.source ? previous.resourceFingerprint : null,
    configComplete: true,
    allTranslationsPresent: languageCoverage.every(
      (c) => !c.missingTitles.length && !c.missingDescriptions.length,
    ),
    count: achievements.length,
    languages,
    languageCoverage,
    astriteItem: {
      id: astrite,
      names: Object.fromEntries(
        Object.entries(lookup(itemKey)).map(([lang, t]) => [lang, t.title]),
      ),
    },
    categories,
    groups,
    achievements,
  }
  validateCatalog(catalog)
  return catalog
}

if (import.meta.main) {
  const check = process.argv[2] === '--check'
  if (process.argv.length > (check ? 3 : 2)) throw Error('Usage: pnpm achievement:sync [--check]')
  if (offline && !check)
    throw Error(
      'Achievement sync requires an online version check. Use --check to verify the saved snapshot offline.',
    )
  const previous = await readCatalog()
  if (check && !previous.source.endsWith('/' + gameRevision))
    throw Error('The saved achievement catalog uses a different game data revision')
  const version = check
    ? offline
      ? previous.gameDataVersion
      : await readResourceVersion()
    : await syncResourceVersion()
  const catalog = await collectAchievements(previous, version)
  const json = JSON.stringify(catalog, null, 2) + '\n'
  if (check) {
    if (!isDeepStrictEqual(JSON.parse(json), previous))
      throw Error('Generated achievement catalog differs from data/achievement-catalog.json')
  } else {
    await writeFile('data/achievement-catalog.json', json)
  }
  console.log(
    check ? 'Verified achievements:' : 'Generated achievements:',
    catalog.count,
    'Resource version:',
    version,
    'New IDs:',
    catalog.count - previous.achievements.length,
  )
}
