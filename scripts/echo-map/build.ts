import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { selectMapDataset } from '#src/features/echo-map/domain/map-data.ts'
import type { MapBase, MapCoverage } from '#src/features/echo-map/domain/types.ts'
import { projectPath, writeJson } from './lib/files.ts'
import { dataset } from './validate-data.ts'

// Tile selection and restoring the viewport don't require pixel coverage or point details.
const { states, source, version, echoes, sonatas } = selectMapDataset(dataset)
const coverage: MapCoverage = {}
const base: MapBase = {
  version,
  source,
  states: states.map((state) => ({
    ...state,
    layeredMaps: state.layeredMaps.map((group) => {
      coverage[state.id + ':' + group.id] = group.coverage
      return { ...group, coverage: [] }
    }),
  })),
  echoes: echoes.map(({ id }) => ({ id })),
  sonatas: sonatas.map(({ id }) => ({ id })),
}
const output = join(projectPath(), 'data/build')
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const options = { compact: true, skipUnchanged: true }
await writeJson(join(output, 'map-coverage.json'), coverage, options)
await writeJson(
  join(output, 'map-base.json'),
  {
    ...base,
    coverageVersion: hash(JSON.stringify(coverage)),
    pointsVersion: hash(await readFile(join(output, 'game-points.json'))),
  },
  options,
)

execFileSync(
  'cargo',
  [
    'build',
    '--manifest-path',
    'crates/route-planner/Cargo.toml',
    '--release',
    '--target',
    'wasm32-unknown-unknown',
  ],
  { stdio: 'inherit' },
)
