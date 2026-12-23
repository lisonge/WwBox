import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { gameDataRoot, gameRevision } from './game-source.ts'

export const offline = process.env.WUWA_MAP_OFFLINE === '1'
export const tableCache = join('artifacts', 'map-text', gameRevision)
const auditFile = process.env.WUWA_MAP_AUDIT_FILE
const inputs = new Map<string, { kind: string; id: string; file: string; source: string }>()
export function recordInput(kind: string, id: string, file: string, source: string) {
  if (!auditFile) return
  inputs.set(kind + ':' + id, { kind, id, file: relative(process.cwd(), resolve(file)), source })
}
if (auditFile) {
  process.once('exit', () => {
    mkdirSync(dirname(auditFile), { recursive: true })
    writeFileSync(auditFile, JSON.stringify([...inputs.values()], null, 2) + '\n')
  })
}

export async function readGameTable<T>(
  name: string,
  path: string,
  explicitCache?: string,
): Promise<T[]> {
  let file = join(explicitCache ?? tableCache, name + '.json')
  const legacyCache = join('artifacts', 'map-text', name + '.json')
  if (offline && !explicitCache && !existsSync(file) && existsSync(legacyCache)) file = legacyCache
  if (!existsSync(file)) {
    if (offline || explicitCache) throw Error('Missing local game table: ' + file)
    const response = await fetch(gameDataRoot + path)
    if (!response.ok) throw Error('Game table HTTP ' + response.status + ' ' + path)
    const text = await response.text()
    JSON.parse(text)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  recordInput('table', name, file, gameDataRoot + path)
  return JSON.parse(readFileSync(file, 'utf8')) as T[]
}
