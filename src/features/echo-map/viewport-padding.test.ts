import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fitMapPadding } from './map/viewport-padding.ts'

describe('map fit padding', () => {
  it('preserves measured panel insets when enough map space remains', () => {
    assert.deepEqual(fitMapPadding(1280, 800, [16, 685, 16, 16]), [16, 685, 16, 16])
    assert.deepEqual(fitMapPadding(390, 844, [16, 16, 675, 16]), [16, 16, 675, 16])
  })

  for (const [width, height] of [
    [320, 568],
    [390, 300],
    [844, 390],
    [100, 80],
    [0, 0],
  ])
    it(`keeps a usable area at ${width} × ${height}, including keyboard occlusion`, () => {
      const [top, right, bottom, left] = fitMapPadding(width, height, [96, 360, 700, 96])
      assert.ok(width - right - left >= Math.min(96, width / 2) - 0.001)
      assert.ok(height - top - bottom >= Math.min(96, height / 2) - 0.001)
      assert.equal(
        [top, right, bottom, left].every((value) => Number.isFinite(value) && value >= 0),
        true,
      )
    })

  it('ignores nonfinite and negative measurements during layout transitions', () => {
    assert.deepEqual(fitMapPadding(390, 844, [NaN, -10, Infinity, 16]), [0, 0, 0, 16])
  })
})
