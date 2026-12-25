import { uiVersion } from './desktop/ui-version.ts'
import { appLanguages, translations } from '#src/i18n/resources.ts'
import { spawnSync } from 'node:child_process'
import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
process.env.UI_VERSION ??= uiVersion()

function run(args: string[]) {
  const result = spawnSync('pnpm', ['exec', ...args], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
run(['node', 'scripts/generate-catalog-data.ts'])
run(['node', 'scripts/echo-map/build.ts'])
run(['tsc', '--noEmit'])
run(['vite', 'build'])
{
  const destination = join(root, 'dist')
  const metadata = {
    ...JSON.parse(await readFile(join(root, 'config/ui-release.json'), 'utf8')),
    version: process.env.UI_VERSION,
  }
  await mkdir(destination, { recursive: true })
  await writeFile(join(destination, 'version.txt'), metadata.version + '\n')
  await writeFile(join(destination, 'ui.json'), JSON.stringify(metadata))
  const locales: Record<string, unknown> = {}
  for (const language of appLanguages) {
    const data = translations[language]
    locales[language] = {
      native: data.native,
      common: { desktopTitle: data.common.desktopTitle },
      desktop: { failed: data.desktop.failed },
    }
  }
  await writeFile(join(destination, 'native-locales.json'), JSON.stringify(locales))

  if (process.platform === 'win32') {
    // Mirror only the finished build and discard stale hashed chunks.
    const debugFrontend = join(root, 'src-tauri/target/debug/frontend')
    await rm(debugFrontend, { recursive: true, force: true })
    // The running Debug host treats version.txt as the build completion signal.
    const versionFile = join(destination, 'version.txt')
    await cp(destination, debugFrontend, {
      recursive: true,
      filter: (source) => source !== versionFile,
    })
    await copyFile(versionFile, join(debugFrontend, 'version.txt'))
  }
}
