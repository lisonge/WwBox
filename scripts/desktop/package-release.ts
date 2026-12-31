import { readFile, writeFile, cp, mkdir, copyFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { loadReleaseNotes } from './release-notes.ts'

export async function packageRelease(
  root: string,
  kind: 'frontend' | 'native',
  version: string,
  tag: string,
  env = process.env,
) {
  root = resolve(root)
  if (kind !== 'frontend' && kind !== 'native') throw new Error('Expected frontend or native')
  const repository = env.GITHUB_REPOSITORY ?? 'lisonge/WwBox'
  const output = join(root, 'artifacts/release', kind)
  const packageDir = resolve(output, 'package')
  if (
    !packageDir.startsWith(
      resolve(root, 'artifacts/release') + (process.platform === 'win32' ? '\\' : '/'),
    )
  )
    throw new Error('Package directory must be inside release artifacts')
  // Only this generated package directory is replaced on a repeated local build.
  await rm(packageDir, { recursive: true, force: true })
  await mkdir(join(packageDir, 'dist'), { recursive: true })
  await copyFile(new URL('../../LICENSE', import.meta.url), join(packageDir, 'LICENSE'))
  let requirements: Record<string, unknown>
  if (kind === 'frontend') {
    const directory = join(root, 'dist')
    const metadata = JSON.parse(await readFile(join(directory, 'ui.json'), 'utf8'))
    if (metadata.version !== version)
      throw new Error('UI package version must match the built UI metadata')
    requirements = {
      protocolMajor: metadata.protocolMajor,
      requiredCapabilities: metadata.requiredCapabilities,
    }
    await cp(directory, join(packageDir, 'dist'), { recursive: true })
  } else {
    const { notes, history } = await loadReleaseNotes(root, tag, version, env)
    requirements = { installer: 'nsis', notes, history }
    const asset = `WwBox_${version}_x64-setup.exe`
    const source = join(root, 'src-tauri/target/release/bundle/nsis', asset)
    await copyFile(source, join(packageDir, 'dist/setup.exe'))
    await copyFile(source, join(output, asset))
    await writeFile(
      join(output, 'release-notes.md'),
      `<details open>\n<summary>简体中文</summary>\n\n${notes['zh-CN']}\n\n</details>\n\n<details>\n<summary>English</summary>\n\n${notes.en}\n\n</details>\n`,
    )
  }
  const updateManifest = { schemaVersion: 2, version, ...requirements }
  await writeFile(join(packageDir, 'dist/manifest.json'), JSON.stringify(updateManifest))
  await writeFile(
    join(packageDir, 'package.json'),
    JSON.stringify(
      {
        name: kind === 'native' ? 'wwbox-setup' : 'wwbox-ui',
        version,
        license: 'GPL-3.0-only',
        description: kind === 'native' ? 'WwBox Windows installer' : 'WwBox desktop UI resources',
        repository: { type: 'git', url: `git+https://github.com/${repository}.git` },
        files: ['dist'],
        publishConfig: { access: 'public', registry: 'https://registry.npmjs.org' },
        updateManifest,
      },
      null,
      2,
    ),
  )
  console.log(`Packaged ${kind} ${version}`)
  return packageDir
}

if (import.meta.main) {
  const kind = process.argv[2]
  const version = process.env.RELEASE_VERSION
  const tag = process.env.RELEASE_TAG ?? ''
  if (kind !== 'frontend' && kind !== 'native') throw new Error('Expected frontend or native')
  if (!version || !/^\d+\.\d+\.\d+$/.test(version) || (kind === 'native' && !tag))
    throw new Error('Missing release version or tag')
  await packageRelease(resolve(import.meta.dirname, '../..'), kind, version, tag)
}
