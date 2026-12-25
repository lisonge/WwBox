import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, cp, mkdtemp, readFile, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { projectPath } from './lib/files.ts'

test('a clean checkout builds points without the client and caches only complete builds', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'wwbox-points-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const script = 'scripts/echo-map/build-points.ts'
  const algorithm = 'scripts/echo-map/lib/game/group-echo-spawns.ts'
  const spawns = 'data/echo-map/generated/echo-spawns.json'
  const navigation = 'data/echo-map/generated/map-points.json'
  for (const path of [
    'package.json',
    script,
    algorithm,
    'scripts/echo-map/lib/game/point-base.ts',
    'scripts/echo-map/lib/files.ts',
    'src/features/echo-map/domain/projection.ts',
    'public/echo-map/map-data.json',
    spawns,
    navigation,
  ]) {
    await cp(join(projectPath(), path), join(root, path))
  }
  const build = () => execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
  const output = join(root, 'public/echo-map/game-points.json')
  assert.match(build(), /Generated map points/)
  const original = await readFile(output, 'utf8')
  await utimes(output, 1, 1)
  assert.match(build(), /cache hit/)
  assert.equal((await stat(output)).mtimeMs, 1000)

  await rm(output)
  assert.match(build(), /Generated map points/)
  assert.equal(await readFile(output, 'utf8'), original)
  for (const path of [spawns, navigation, algorithm]) {
    await appendFile(join(root, path), '\n')
    assert.match(build(), /Generated map points/, path)
  }
})
