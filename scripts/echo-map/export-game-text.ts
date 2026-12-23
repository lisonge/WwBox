import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { appLanguages, contentLanguageCodes } from '#src/i18n/resources.ts'
import bindings from '#root/data/echo-map/generated/map-text-ids.json' with { type: 'json' }
import gameCatalog from '#root/data/echo-map/generated/catalog-data.json' with { type: 'json' }
import type { MapPointLocations } from '#src/features/echo-map/domain/types.ts'
import { gameRevision } from './lib/game-source.ts'
import { readJson, writeJson } from './lib/files.ts'
import { readGameTable, recordInput } from './lib/local-resources.ts'
import { cleanGameText, readSqliteTexts, mergeGameTexts } from './lib/sqlite-text.ts'

const input = process.argv[2]
const sqliteOnly = !!input && existsSync(join(input, 'zh-Hans', 'lang_multi_text.db'))
const databases = sqliteOnly ? input : process.env.WUWA_MAP_TEXT_DB
const texts: Record<string, string[]> = {}
for (const row of [...gameCatalog.echoes, ...gameCatalog.sonatas]) texts[row.textId] = []
for (const id of Object.values(bindings.index)) texts[id] = []
const points = await readJson<MapPointLocations>('public/echo-map/game-points.json')
for (const row of [
  ...points.navigationPoints,
  ...points.regionLabels,
  ...points.mapNavigation,
  ...points.mapNavigation.flatMap((c) => c.groups),
])
  texts[row.textId] = []
const ids = new Set(Object.keys(texts))
const coverage = []
const incomplete: string[] = []
for (const language of appLanguages) {
  const lang = contentLanguageCodes[language]
  const local = databases
    ? readSqliteTexts(databases, lang, ids)
    : { values: new Map<string, string>(), files: [] }
  for (const file of local.files)
    recordInput('sqlite', file, file, 'Existing plaintext database; original provenance unverified')
  const cached = new Map<string, string>()
  // Complete SQLite input requires no JSON cache. Partial input is combined
  // with existing JSON only after checking all overlapping texts for equality.
  if (!sqliteOnly && local.values.size !== ids.size) {
    for (const part of ['multi_text', 'multi_text_1sthalf', 'multi_text_2ndhalf']) {
      const rows = await readGameTable<{ Id: string; Content: string | null }>(
        lang + '-' + part,
        'Textmaps/' + lang + '/' + part + '/MultiText.json',
        input,
      )
      for (const { Id, Content } of rows) {
        if (!ids.has(Id) || !Content?.trim()) continue
        const value = cleanGameText(Content)
        if (cached.has(Id) && cached.get(Id) !== value)
          throw Error('Conflicting game text ' + lang + ' ' + Id)
        cached.set(Id, value)
      }
    }
  }
  const used = mergeGameTexts(local.values, cached, lang)
  const missingFromSqlite = [...ids].filter((id) => !local.values.has(id))
  const missing = [...ids].filter((id) => !used.has(id))
  coverage.push({
    language,
    files: local.files,
    sqlite: local.values.size,
    json: [...ids].filter((id) => !local.values.has(id) && cached.has(id)).length,
    missing,
    missingFromSqlite,
  })
  for (const id of missing) incomplete.push(lang + ' ' + id)
  for (const [id, values] of Object.entries(texts)) values.push(used.get(id) ?? '')
}
await writeJson('artifacts/map-local/text-coverage.json', { requiredIds: ids.size, coverage })
if (incomplete.length) throw Error('Missing game texts:\n' + incomplete.join('\n'))
const output = { revision: sqliteOnly ? 'local' : gameRevision, languages: appLanguages, texts }
await writeJson('data/echo-map/generated/game-text.json', output, { compact: true })
console.log('Exported', ids.size, 'game text IDs in', appLanguages.length, 'languages')
