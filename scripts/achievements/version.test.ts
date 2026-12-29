import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseResourceVersion, resolveSyncVersion } from './version.ts'

test('uses the export resource version and never the package version', () => {
  assert.equal(
    parseResourceVersion(
      '> Game Version: 4.0.0</br>\r\n> Resource Version: 4.0.8</br>\r\n> Changelist: 9981458',
    ),
    '4.0.8',
  )
  assert.throws(
    () => parseResourceVersion('> Game Version: 4.0.0</br>'),
    /Missing Resource Version/,
  )
})

test('sync requires a current local game but warns and keeps the actual export version', (t) => {
  const current = {
    state: { resourceVersion: '4.0.12' },
    localGame: { status: 'CURRENT' as const, resourceVersion: '4.0.12' },
    message: 'verification failed',
  }
  const warn = t.mock.method(console, 'warn', () => {})
  assert.equal(resolveSyncVersion('4.0.12', current), '4.0.12')
  assert.equal(warn.mock.callCount(), 0)
  assert.equal(resolveSyncVersion('4.0.8', current), '4.0.8')
  assert.equal(warn.mock.callCount(), 1)
  assert.match(warn.mock.calls[0].arguments[0], /4\.0\.8.*4\.0\.12/)
  assert.throws(
    () => resolveSyncVersion('4.0.12', { ...current, state: null, localGame: null }),
    /verification failed/,
  )
  for (const status of [
    'VERSION_MISMATCH',
    'PATCH_MISMATCH',
    'NOT_FOUND',
    'UNAVAILABLE',
  ] as const) {
    assert.throws(
      () =>
        resolveSyncVersion('4.0.8', {
          ...current,
          localGame: { status, resourceVersion: status === 'PATCH_MISMATCH' ? '4.0.12' : null },
        }),
      /Local game is not current/,
    )
  }
})
