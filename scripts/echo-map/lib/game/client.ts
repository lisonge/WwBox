import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const gameClient =
  process.env.WUWA_CLIENT ?? 'C:/Program Files/Wuthering Waves/Wuthering Waves Game/Client'
export const MAP_PAK_NAME = 'pakchunk43-WindowsNoEditor_P.pak'

// Saved/Resources is organized by package version. The active hotfix version
// is in the mounted path, not the package directory or the download cache.
export function mountedMapPatches(client: string) {
  const resources = join(client, 'Saved/Resources')
  const current = readdirSync(resources)
    .filter((s) => /^\d+\.\d+\.\d+$/.test(s))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .at(-1)
  if (!current) return []
  const base = join(resources, current)
  const lines = readFileSync(join(base, 'Mount/MountResource.txt'), 'utf8')
    .split('::Del::')[0]
    .split(/\r?\n/)
  const patches = []
  for (const line of lines) {
    const [path, , hash] = line.split(',')
    const match = /^Resource\/(\d+(?:\.\d+)+)\/([^/]+)$/.exec(path)
    if (match && match[2] + '.pak' === MAP_PAK_NAME) {
      patches.push({
        file: join(base, path + '.pak'),
        resourceVersion: match[1],
        hash: hash?.toUpperCase(),
      })
    }
  }
  return patches
}
