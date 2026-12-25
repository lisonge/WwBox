import { isMainModule, projectPath } from './lib/files.ts'
import { checkHotUpdate, DEFAULT_BOOTSTRAP_URL } from './lib/game/hot-update.ts'

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (name: string) => args.includes(name)
  const value = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }

  const result = await checkHotUpdate({
    statePath: projectPath(value('--state') ?? 'scripts/echo-map/state/hot-update.json'),
    bootstrapUrl: value('--bootstrap') ?? DEFAULT_BOOTSTRAP_URL,
    resUri: value('--res-uri'),
    knownEtag: value('--known-etag'),
    writeState: !flag('--dry-run'),
  })

  if (flag('--json')) console.log(JSON.stringify(result, null, 2))
  else console.log(result.message)

  // Exit codes: 0 = no action needed, 2 = MAP_RELEVANT (inspect candidate points),
  // 1 = verification or key rotation failure (previous state preserved).
  process.exitCode =
    result.status === 'MAP_RELEVANT'
      ? 2
      : result.status === 'KEY_ROTATION_REQUIRED' || result.status === 'VERIFY_FAILED'
        ? 1
        : 0
}
