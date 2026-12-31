import { uiVersion } from './ui-version.ts'
import { spawnSync } from 'node:child_process'
import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function mirrorConfig(kind: string | undefined, version: string | undefined) {
  if (kind !== 'native' && kind !== 'frontend') throw new Error('Expected frontend or native')
  if (!version || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Expected published npm version')
  return { packageName: kind === 'native' ? 'wwbox-setup' : 'wwbox-ui', version }
}

export function releaseConfig(kind: string | undefined, env = process.env, now = Date.now()) {
  if (kind !== 'native' && kind !== 'frontend') throw new Error('Expected frontend or native')
  let tag = ''
  let version: string
  if (kind === 'frontend') {
    if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch')
      throw new Error('UI releases require workflow_dispatch')
    version = env.UI_VERSION ?? uiVersion(now)
  } else {
    tag = env.GITHUB_REF_NAME ?? ''
    const match = /^v(\d+\.\d+\.\d+)$/.exec(tag)
    if (env.GITHUB_REF_TYPE !== 'tag' || !match) throw new Error('Select a stable vX.Y.Z tag')
    version = match[1]!
  }
  return {
    kind,
    tag,
    ...mirrorConfig(kind, version),
    directory: join('artifacts', 'release', kind),
    asset: `WwBox_${version}_x64-setup.exe`,
  }
}

function runCommand(command: string, args: string[]) {
  if (command === 'pnpm' && !process.env.npm_execpath)
    throw new Error('Run release publishing with pnpm exec node')
  const pnpmPath = process.env.npm_execpath ?? ''
  const pnpmIsScript = /\.[cm]?js$/.test(pnpmPath)
  const executable = command === 'pnpm' ? (pnpmIsScript ? process.execPath : pnpmPath) : command
  const commandArgs = command === 'pnpm' && pnpmIsScript ? [pnpmPath, ...args] : args
  const result = spawnSync(executable, commandArgs, { stdio: 'inherit' })
  if (result.error) throw result.error
  return result.status === 0
}

export function publishRelease(config: ReturnType<typeof releaseConfig>, run = runCommand) {
  function required(command: string, args: string[]) {
    if (!run(command, args)) throw new Error(command + ' publish failed')
  }
  required('pnpm', [
    'publish',
    join(config.directory, 'package'),
    '--access',
    'public',
    '--registry',
    'https://registry.npmjs.org',
    '--provenance',
    '--no-git-checks',
  ])
  if (config.kind === 'native') {
    required('gh', [
      'release',
      'create',
      config.tag,
      join(config.directory, config.asset),
      '--verify-tag',
      '--latest',
      '--notes-file',
      join(config.directory, 'release-notes.md'),
    ])
  }
}

export async function triggerMirrorSync(
  { packageName, version }: ReturnType<typeof mirrorConfig>,
  request = fetch,
  wait = () => delay(15_000),
) {
  // npm can report a successful publish before the new version is publicly visible.
  const registry = `https://registry.npmjs.org/${packageName}/${version}`
  const deadline = Date.now() + 5 * 60_000
  while (true) {
    const response = await request(`${registry}?t=${Date.now()}`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(10_000),
    })
    if (response.ok) break
    if (response.status !== 404 || Date.now() >= deadline)
      throw new Error(`npm lookup for ${packageName}@${version} returned HTTP ${response.status}`)
    await wait()
  }

  const url = `https://registry.npmmirror.com/-/package/${packageName}/syncs`
  const response = await request(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`npmmirror sync returned HTTP ${response.status}`)
  const task = await response.json()
  if (!task.ok || !task.id) throw new Error(`npmmirror rejected sync for ${packageName}`)
  console.log(`Requested npmmirror sync for ${packageName}@${version}: ${url}/${task.id}/log`)
}

async function main() {
  const [action, kind, version] = process.argv.slice(2)
  if (action === 'sync') return triggerMirrorSync(mirrorConfig(kind, version))
  const config = releaseConfig(kind)
  if (action === 'prepare') {
    if (!process.env.GITHUB_ENV) throw new Error('Missing GITHUB_ENV')
    await appendFile(
      process.env.GITHUB_ENV,
      `RELEASE_VERSION=${config.version}\nRELEASE_TAG=${config.tag}\nUI_VERSION=${config.kind === 'frontend' ? config.version : uiVersion()}\n`,
    )
    if (config.kind === 'native')
      await writeFile('release-config.json', JSON.stringify({ version: config.version }))
  } else if (action === 'publish') {
    publishRelease(config)
  } else {
    throw new Error('Expected prepare, publish or sync')
  }
}

if (import.meta.main) await main()
