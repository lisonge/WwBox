import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { packageRelease } from './package-release.ts'
import { appLanguages } from '#src/i18n/resources.ts'

const root = resolve('artifacts/npm-update-test')
const env = {}

test('real npm packages contain only dist payloads and matching readable metadata', async () => {
  await mkdir(join(root, 'dist/assets'), { recursive: true })
  await writeFile(join(root, 'dist/index.html'), '<html>Test UI</html>')
  await writeFile(join(root, 'dist/assets/app.js'), 'console.log("UI test")')
  await writeFile(
    join(root, 'dist/ui.json'),
    JSON.stringify({ version: '1.2.3', protocolMajor: 3, requiredCapabilities: {} }),
  )
  await mkdir(join(root, 'src-tauri/target/release/bundle/nsis'), { recursive: true })
  await writeFile(
    join(root, 'src-tauri/target/release/bundle/nsis/WwBox_1.2.3_x64-setup.exe'),
    'Test installer',
  )
  await mkdir(join(root, 'release-notes'), { recursive: true })
  const notes = Object.fromEntries(appLanguages.map((language) => [language, `Notes ${language}`]))
  const previous = Object.fromEntries(
    appLanguages.map((language) => [language, `Earlier ${language}`]),
  )
  await writeFile(join(root, 'release-notes/v1.1.10.json'), JSON.stringify(previous))
  await writeFile(join(root, 'release-notes/v1.2.2.json'), JSON.stringify(previous))
  await writeFile(join(root, 'release-notes/v1.2.3.json'), JSON.stringify(notes))
  await writeFile(join(root, 'release-notes/v1.2.10.json'), JSON.stringify(notes))
  for (const kind of ['frontend', 'native'] as const) {
    const directory = await packageRelease(
      root,
      kind,
      '1.2.3',
      kind === 'native' ? 'v1.2.3' : 'ui-v1.2.3',
      env,
    )
    const metadata = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
    const manifest = JSON.parse(await readFile(join(directory, 'dist/manifest.json'), 'utf8'))
    assert.deepEqual(metadata.updateManifest, manifest)
    assert.equal(metadata.name, kind === 'native' ? 'wwbox-setup' : 'wwbox-ui')
    assert.equal(metadata.version, '1.2.3')
    assert.equal(metadata.license, 'GPL-3.0-only')
    assert.equal(
      await readFile(join(directory, 'LICENSE'), 'utf8'),
      await readFile('LICENSE', 'utf8'),
    )
    assert.deepEqual(metadata.files, ['dist'])
    assert.equal(metadata.repository.url, 'git+https://github.com/lisonge/WwBox.git')
    assert.equal(manifest.payload, undefined)
    assert.equal(manifest.signature, undefined)
    assert.equal(manifest.schemaVersion, 2)
    assert.equal(manifest.kind, undefined)
    assert.equal(manifest.files, undefined)
    assert.equal(manifest.size, undefined)
    const entry = kind === 'native' ? 'setup.exe' : 'index.html'
    assert.equal(
      await readFile(join(directory, 'dist', entry), 'utf8'),
      kind === 'native' ? 'Test installer' : '<html>Test UI</html>',
    )
    if (kind === 'native') {
      assert.deepEqual(manifest.notes, notes)
      assert.deepEqual(manifest.history, { '1.1.10': previous, '1.2.2': previous })
      const githubNotes = await readFile(join(directory, '../release-notes.md'), 'utf8')
      assert.match(githubNotes, /Notes zh-CN/)
      assert.match(githubNotes, /Notes en/)
      assert.doesNotMatch(githubNotes, /Notes ja/)
      assert.doesNotMatch(githubNotes, /Earlier/)
    } else {
      assert.equal(manifest.notes, undefined)
      assert.equal(manifest.history, undefined)
    }
    const pnpm = process.env.npm_execpath!
    assert.ok(pnpm, 'Run tests using pnpm exec node')
    const isScript = /\.[cm]?js$/.test(pnpm)
    const result = spawnSync(
      isScript ? process.execPath : pnpm,
      [...(isScript ? [pnpm] : []), 'pack', '--pack-destination', join(directory, '..')],
      { cwd: directory, encoding: 'utf8' },
    )
    assert.equal(result.status, 0, result.stderr)
  }
  for (const tag of ['v1.2.2', 'v1.2.3']) {
    await writeFile(join(root, `release-notes/${tag}.json`), JSON.stringify({ en: 'Incomplete' }))
    await assert.rejects(packageRelease(root, 'native', '1.2.3', 'v1.2.3', env), /all ten/)
  }
})
