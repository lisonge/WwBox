import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

export function projectPath(...parts: string[]): string {
  const path = parts
    .join('/')
    .replace(/^data(?=\/|$)/, 'data/echo-map')
    .replace(/^public\/data\//, 'public/echo-map/')
    .replace(/^\.local\//, 'artifacts/echo-map/')
  return resolve(projectRoot, path)
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T
}

export async function writeJson(
  path: string,
  value: unknown,
  options: { compact?: boolean; skipUnchanged?: boolean } = {},
): Promise<void> {
  const text = JSON.stringify(value, null, options.compact ? undefined : 2) + '\n'
  if (options.skipUnchanged) {
    try {
      if ((await readFile(path, 'utf8')) === text) return
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }
  await mkdir(dirname(path), { recursive: true })
  const temporaryPath = `${path}.${process.pid}.tmp`
  await writeFile(temporaryPath, text, 'utf8')
  await rename(temporaryPath, path)
}

export function isMainModule(importMetaUrl: string): boolean {
  const entryPath = process.argv[1]
  return entryPath !== undefined && importMetaUrl === pathToFileURL(entryPath).href
}
