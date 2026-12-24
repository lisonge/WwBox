import assert from 'node:assert/strict'
import test from 'node:test'
import { appLanguages } from '#src/i18n/resources.ts'
import links from '#src/data/image-links.json' with { type: 'json' }
import roles from '#src/data/roles.json' with { type: 'json' }
import { imageCdnRoot, imageUrl } from './image-cdn.ts'
import { kuroImageRoot } from './image-path.ts'

test('interface images and avatars use a pinned revision outside simplified Chinese', () => {
  assert.match(imageCdnRoot, /^https:\/\/cdn\.jsdelivr\.net\/gh\/lisonge\/WwBox@[a-f0-9]{40}\/$/)
  const urls = [
    ...Object.values(links),
    ...Object.values(roles.roles).map((role) => role.avatarUrl),
  ]
  for (const language of appLanguages) {
    for (const url of urls) {
      assert.ok(url.startsWith(kuroImageRoot))
      const expected = language === 'zh-CN' ? url : imageCdnRoot + 'images/' + url.split('/').at(-1)
      assert.equal(imageUrl(url, language), expected)
    }
  }
})
