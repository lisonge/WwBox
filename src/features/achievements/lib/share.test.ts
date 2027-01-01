import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { readCatalog, buildAchievementCatalog } from '#root/build/public-catalog.ts'
import { createAchievementView } from '#src/core/catalog/model.ts'
import {
  getExclusiveAchievements,
  summarize,
  isFinished,
  exportPayload,
  parseAccountView,
} from '#src/core/accounts/achievement-view.ts'
import { decodeV1, encodeV1, shareIds, sharedArchive } from '#src/core/share/achievements.ts'
import { rankSelection, unrankSelection } from '#src/core/share/combinadic.ts'

const catalog = buildAchievementCatalog(await readCatalog())
const preview = createAchievementView(catalog)

test('V1 freezes the published 4.0 ID order and scopes complements to the original game version', () => {
  const hash = createHash('sha256')
    .update(JSON.stringify(shareIds(catalog, '4.0', true)))
    .digest('hex')
  assert.equal(hash, '1c27b92890e8967ed81af69a21acf902299f0dfcb20526822715466dd0f50198')
  const first = decodeV1(catalog, 'EA1oz31DABWF')!
  assert.equal(first.uid, '123456789')
  assert.deepEqual([...first.completed], [100101])
  const historical = decodeV1(catalog, 'BAABA')!
  assert.equal(historical.version, '1.0')
  assert.equal(historical.completed.size, 198)
  assert.equal(historical.completed.has(201704), false)
  assert.equal(historical.uid, null)
  const view = sharedArchive(catalog, historical)
  assert.equal(view.account?.count, 198)
  assert.equal(view.achievements.find((a) => a.id === 201704)?.status, 'unknown')
})

test('combination ranks are unique and invertible for every small subset', () => {
  for (let n = 1; n <= 10; n++) {
    const seen = new Set<string>()
    for (let mask = 0; mask < 2 ** n; mask++) {
      const bits = Array.from({ length: n }, (_, i) => !!(mask & (1 << i)))
      const k = bits.filter(Boolean).length
      const { rank, width } = rankSelection(bits, k)
      seen.add(k + '/' + rank)
      assert.deepEqual(unrankSelection(n, k, rank, width), bits)
    }
    assert.equal(seen.size, 2 ** n)
  }
})

test('account IDs and completion sets round-trip in either direction independent of display order', () => {
  const n = preview.count
  for (const k of [0, 1, 31, 32, Math.floor(n / 2), Math.floor(n / 2) + 1, n - 10, n - 1, n]) {
    const data = createAchievementView(catalog)
    data.uid = k ? '9007199254740993' : null
    data.achievements.reverse()
    for (const item of data.achievements.slice(0, k))
      item.status = item.hidden ? 'reward_claimed' : 'completed'
    const encoded = encodeV1(catalog, data)
    assert.match(encoded, /^[A-Za-z0-9_-]+$/)
    const snapshot = decodeV1(catalog, encoded)!
    assert.equal(snapshot.uid, data.uid)
    assert.deepEqual(
      snapshot.completed,
      new Set(data.achievements.filter(isFinished).map((item) => item.id)),
    )
    const saved = exportPayload(sharedArchive(catalog, snapshot))
    assert.equal(saved.completedCount, k)
    assert.equal(encodeV1(catalog, parseAccountView(saved, catalog)), encoded)
  }
})

test('sharing preserves exclusive choices and dynamic catalog membership without exporting account progress', () => {
  for (const include of [false, true]) {
    const ids = shareIds(catalog, '4.0', include)
    const data = sharedArchive(catalog, {
      ids,
      completed: new Set([200711]),
      uid: '123456789',
    })
    const snapshot = decodeV1(catalog, encodeV1(catalog, data))!
    const view = sharedArchive(catalog, snapshot)
    assert.deepEqual([...snapshot.completed], [200711])
    assert.equal(
      view.achievements.some((a) => a.id === 400205),
      include,
    )
    const summary = summarize(view.achievements, getExclusiveAchievements(view.achievements))
    assert.equal(summary.total, 1406 + Number(include))
    assert.equal(summary.finished, 1)
    assert.equal(view.account?.starCount, summary.completedAstrite)
  }
})

test('reject invalid headers, truncation, padding and out-of-range ranks', () => {
  assert.equal(decodeV1(catalog, '__AAA'), null)
  for (const payload of [
    '',
    'EAA',
    'EAAEA',
    'EA!AA',
    'EAgAAA',
    'EAAAAA',
    'EAAAB_',
    'EAAAB__',
    'EAAAvW',
  ])
    assert.throws(() => decodeV1(catalog, payload), payload)
})
