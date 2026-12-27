import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseShareToken, sharePath } from './share.ts'

test('share links keep the protocol version and URL-safe payload in one segment', () => {
  assert.equal(sharePath('/achievement', 1, 'EAAAA'), '/achievement/s/1.EAAAA')
  assert.equal(sharePath('/map', 12, 'a_Z-0'), '/map/s/12.a_Z-0')
  assert.deepEqual(parseShareToken('12.a_Z-0'), { version: '12', payload: 'a_Z-0' })
  for (const token of ['', 'AA', '1/AA', '0.AA', '01.AA', '1.', '1.A.A', '1.A+']) {
    assert.equal(parseShareToken(token), null, token)
  }
})
