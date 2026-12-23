import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readJson, writeJson } from './lib/files.ts'
import { gameRevision } from './lib/game-source.ts'

const databases = process.env.WUWA_MAP_TEXT_DB ?? 'artifacts/map-text/recheck/ConfigDB'
const textures = process.env.WUWA_MAP_TEXTURES ?? 'artifacts/map-text/g4'
const expected = await readJson<{ texts: Record<string, string[]> }>(
  'data/echo-map/generated/game-text.json',
)
if (!existsSync(databases) || !existsSync(textures))
  throw Error('Missing local SQLite or texture directory')
const stages = ['sync-game', 'generate-points', 'export-game-text', 'validate-data']
for (const stage of stages) {
  execFileSync(
    process.execPath,
    [
      '--import',
      new URL('./lib/offline-network.ts', import.meta.url).href,
      'scripts/echo-map/' + stage + '.ts',
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        WUWA_MAP_OFFLINE: '1',
        WUWA_MAP_TEXT_DB: databases,
        WUWA_MAP_TEXTURES: textures,
        WUWA_MAP_AUDIT_FILE: 'artifacts/map-local/' + stage + '-inputs.json',
      },
    },
  )
}
const inputs = (
  await Promise.all(
    stages
      .slice(0, -1)
      .map((stage) =>
        readJson<{ kind: string; id: string; file: string; source: string }[]>(
          'artifacts/map-local/' + stage + '-inputs.json',
        ),
      ),
  )
).flat()
const coverage = await readJson('artifacts/map-local/text-coverage.json')
const markerCounts = {
  standalone: inputs.filter((i) => i.kind === 'marker').length,
  atlas: inputs.filter((i) => i.kind === 'marker-atlas').length,
  supplemental: inputs.filter((i) => i.kind === 'manual-marker').length,
  missing: inputs.filter((i) => i.kind === 'missing-marker').length,
}
const actual = await readJson<typeof expected>('data/echo-map/generated/game-text.json')
const changedIds = Object.keys(actual.texts).filter(
  (id) => JSON.stringify(actual.texts[id]) !== JSON.stringify(expected.texts[id]),
)
await writeJson('artifacts/map-local/report.json', {
  gameRevision,
  networkAccess: false,
  originalSourcesStillIncludeThirdParties: true,
  databases,
  textures,
  textCoverage: coverage,
  markerCounts,
  changedTextIds: changedIds,
  inputs,
  remaining: [
    'Complete, independently sourced multilingual text data. Existing SQLite subsets have unverified provenance.',
    'Independently sourced Echo, Sonata, map, floor, teleport, detection, reward, condition and activity configuration. Current JSON caches come from third-party exports.',
    'Independently sourced images. Existing usable PNGs come from third-party exports.',
    ...(markerCounts.missing
      ? [markerCounts.missing + ' missing marker sprites still use localized text labels.']
      : []),
  ],
})
console.log(
  'Local map generation completed with network access disabled. Report: artifacts/map-local/report.json',
)
