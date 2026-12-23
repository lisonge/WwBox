import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const cleanGameText = (text: string) =>
  text.trim().replace(/<\/?(?:ano|word)(?:=[^>]*)?>/gu, '')

export function readSqliteTexts(root: string, language: string, ids: ReadonlySet<string>) {
  const values = new Map<string, string>()
  const files: string[] = []
  for (const part of ['multi_text', 'multi_text_1sthalf', 'multi_text_2ndhalf', 'hot_patch']) {
    const file = join(root, language, 'lang_' + part + '.db')
    if (!existsSync(file)) continue
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      if (
        db
          .prepare('PRAGMA quick_check')
          .all()
          .some((row) => row.quick_check !== 'ok')
      )
        throw Error('SQLite integrity check failed: ' + file)
      const query = db.prepare('SELECT Content FROM MultiText WHERE Id = ?')
      for (const id of ids) {
        const row = query.get(id)
        if (typeof row?.Content !== 'string' || !row.Content.trim()) continue
        const value = cleanGameText(row.Content)
        if (values.has(id) && values.get(id) !== value)
          throw Error('Conflicting SQLite text: ' + language + ' ' + id)
        values.set(id, value)
      }
      files.push(file)
    } finally {
      db.close()
    }
  }
  return { values, files }
}

export function mergeGameTexts(
  local: ReadonlyMap<string, string>,
  cached: ReadonlyMap<string, string>,
  language: string,
) {
  for (const [id, value] of local) {
    if (cached.has(id) && cached.get(id) !== value)
      throw Error('SQLite/cache text mismatch: ' + language + ' ' + id)
  }
  return new Map([...cached, ...local])
}
