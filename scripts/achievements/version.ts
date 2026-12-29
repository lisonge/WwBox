import { gameDataRoot, gameRevision } from '../echo-map/lib/game-source.ts'
import { checkHotUpdate, type CheckResult } from '../echo-map/lib/game/hot-update.ts'

export function parseResourceVersion(readme: string) {
  const version = /^>\s*Resource Version:\s*(\d+\.\d+\.\d+)(?=\s|<|$)/im.exec(readme)?.[1]
  if (!version) throw Error('Missing Resource Version in game data README at ' + gameRevision)
  return version
}

export function resolveSyncVersion(
  exported: string,
  {
    state,
    localGame,
    message,
  }: Pick<CheckResult, 'localGame' | 'message'> & {
    state: { resourceVersion: string } | null
  },
) {
  if (!state) throw Error(message)
  const latest = state.resourceVersion
  if (localGame?.status !== 'CURRENT' || localGame.resourceVersion !== latest)
    throw Error(
      'Local game is not current (' +
        (localGame?.status ?? 'unknown') +
        ', local ' +
        (localGame?.resourceVersion ?? 'unknown') +
        ', official ' +
        latest +
        '). Check WUWA_CLIENT and update or repair the game.',
    )
  if (exported !== latest)
    console.warn(
      `Warning: using exported game data ${exported} from ${gameRevision}. Local and official resources are ${latest}.`,
    )
  return exported
}

export async function readResourceVersion() {
  const response = await fetch(gameDataRoot + 'README.md', { signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw Error('Game data README HTTP ' + response.status)
  return parseResourceVersion(await response.text())
}

export async function syncResourceVersion() {
  const version = await readResourceVersion()
  // Do not advance the map updater's baseline when checking achievement inputs.
  return resolveSyncVersion(version, await checkHotUpdate({ writeState: false }))
}
