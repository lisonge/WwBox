import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readSqliteTexts, mergeGameTexts } from './lib/sqlite-text.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'wwbox-map-text-'))
  mkdirSync(join(root, 'en'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function add(part: string, rows: [string, string | null][]) {
    const db = new DatabaseSync(join(root, 'en', 'lang_' + part + '.db'))
    db.exec('CREATE TABLE MultiText (Id TEXT PRIMARY KEY, Content TEXT, RedirectDbIndex INTEGER)')
    for (const [id, value] of rows)
      db.prepare('INSERT INTO MultiText VALUES (?, ?, 0)').run(id, value)
    db.close()
  }
  return { root, add }
}

test('reads split and hot-patch SQLite text, ignores unrelated IDs and checks blank redirects', (t) => {
  const { root, add } = fixture(t)
  add('multi_text', [
    ['base', ' Base '],
    ['redirect', null],
    ['unrelated', 'Ignored'],
  ])
  add('multi_text_2ndhalf', [['redirect', '<word>Second</word>']])
  add('hot_patch', [['patch', 'Patched']])
  const result = readSqliteTexts(root, 'en', new Set(['base', 'redirect', 'patch', 'missing']))
  assert.deepEqual(
    [...result.values],
    [
      ['base', 'Base'],
      ['redirect', 'Second'],
      ['patch', 'Patched'],
    ],
  )
  assert.equal(result.files.length, 3)
  assert.equal(result.values.has('missing'), false)
})

test('rejects ambiguous SQLite versions without silently choosing a value', (t) => {
  const { root, add } = fixture(t)
  add('multi_text', [['key', 'Original']])
  add('hot_patch', [['key', 'Different']])
  assert.throws(() => readSqliteTexts(root, 'en', new Set(['key'])), /Conflicting SQLite text/)
})

test('merges partial SQLite and JSON only when overlapping values agree', () => {
  const local = new Map([['key', 'Value']])
  const cached = new Map([
    ['key', 'Value'],
    ['other', 'Other'],
  ])
  assert.equal(mergeGameTexts(local, cached, 'en').size, 2)
  assert.throws(() => mergeGameTexts(local, new Map([['key', 'Conflict']]), 'en'), /mismatch/)
})

test('rejects an invalid SQLite file', (t) => {
  const { root } = fixture(t)
  writeFileSync(join(root, 'en', 'lang_multi_text.db'), 'Invalid database')
  assert.throws(() => readSqliteTexts(root, 'en', new Set(['key'])))
})
