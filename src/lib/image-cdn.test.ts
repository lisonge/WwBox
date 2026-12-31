import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { appLanguages } from '#src/i18n/resources.ts'
import links from '#src/data/image-links.json' with { type: 'json' }
import roles from '#src/data/roles.json' with { type: 'json' }
import { imageCdnRoot, imageUrl } from './image-cdn.ts'
import { kuroImageRoot } from './image-path.ts'
import type { ItemCatalog } from '#root/scripts/items/collect.ts'

test('interface images use a pinned revision outside simplified Chinese', () => {
  assert.match(imageCdnRoot, /^https:\/\/cdn\.jsdelivr\.net\/gh\/lisonge\/WwBox@[a-f0-9]{40}\/$/)
  for (const language of appLanguages) {
    for (const url of Object.values(links)) {
      assert.ok(url.startsWith(kuroImageRoot))
      const expected = language === 'zh-CN' ? url : imageCdnRoot + 'images/' + url.split('/').at(-1)
      assert.equal(imageUrl(url, language), expected)
    }
  }
})

test('avatars reuse role skin WebPs and their existing icon mirror paths', () => {
  const catalog: ItemCatalog = JSON.parse(readFileSync('data/item-catalog.json', 'utf8'))
  const skins = new Set(
    Object.values(catalog.items)
      .filter((item) => item.table === 'roleskin')
      .map((item) => item.iconUrl),
  )
  for (const { id, avatarUrl } of Object.values(roles.roles)) {
    assert.ok(skins.has(avatarUrl), 'Unknown skin avatar for role ' + id)
    assert.ok(avatarUrl.startsWith(kuroImageRoot) && avatarUrl.endsWith('.webp'))
    const mirror = imageCdnRoot + 'icons/' + avatarUrl.split('/').at(-1)
    for (const lang of appLanguages) {
      assert.equal(imageUrl(avatarUrl, lang, 'icons'), lang === 'zh-CN' ? avatarUrl : mirror)
    }
  }
})
