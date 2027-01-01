import { test } from 'node:test'
import assert from 'node:assert/strict'
import { translations, appLanguages, isLanguage, languageOptions } from '#src/i18n/resources.ts'
import { createInstance } from 'i18next'
import { readdirSync, readFileSync } from 'node:fs'
function keys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value)
    .flatMap(([key, entry]) =>
      typeof entry === 'object' && entry !== null
        ? keys(entry as Record<string, unknown>, prefix + key + '.')
        : [prefix + key],
    )
    .sort()
}
test('registered UI languages match the ten game languages and bundled locale files', () => {
  assert.deepEqual(appLanguages, ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'es', 'fr', 'pt', 'th'])
  assert.deepEqual(
    readdirSync(new URL('../i18n/', import.meta.url))
      .filter((name) => name.endsWith('.json'))
      .sort(),
    appLanguages.map((code) => `${code}.json`).sort(),
  )
  assert.deepEqual(
    languageOptions.map((option) => option.value),
    appLanguages,
  )
  for (const value of [...appLanguages, 'id', 'ru', 'vi', 'toString', '__proto__', null]) {
    assert.equal(isLanguage(value), appLanguages.includes(value as (typeof appLanguages)[number]))
  }
})

for (const language of appLanguages)
  test(`${language} covers every key and preserves interpolation and file filters`, async () => {
    const zh = translations['zh-CN']
    const locale = translations[language]
    assert.deepEqual(keys(zh), keys(locale))
    const instance = createInstance()
    await instance.init({
      lng: language,
      fallbackLng: false,
      resources: { [language]: { translation: locale } },
    })
    for (const key of keys(zh)) {
      const read = (root: object) =>
        key
          .split('.')
          .reduce((v, k) => (v as Record<string, unknown>)[k], root as unknown) as string
      const a = read(zh),
        b = read(locale)
      assert.ok(a.trim() && b.trim(), key)
      assert.deepEqual(
        a.match(/\{\{[^}]+\}\}/g)?.sort() ?? [],
        b.match(/\{\{[^}]+\}\}/g)?.sort() ?? [],
        key,
      )
      assert.ok(instance.exists(key), `${language}.${key}`)
      const rendered = instance.t(key, {
        count: 2,
        types: 3,
        name: 'CATEGORY',
        added: 3,
        changed: 2,
        removed: 1,
        value0: 'VALUE',
        groups: 7,
        entries: 14,
        reason: 'REASON',
        time: 'TIME',
        seconds: 26,
        astrite: 10,
        area: 'AREA',
        action: 'ACTION',
        from: 1,
        to: 2,
        current: 1,
        minimum: 'MINIMUM',
        total: 3,
        size: 1.38,
        achievable: 2,
        received: 1,
        percent: 50,
        version: 'VERSION',
        edition: 'EDITION',
        id: 100,
        uid: '10001',
        incoming: '2020-01-01',
        existing: '2020-01-02',
        stage: 'STAGE',
        code: 'CODE',
        field: 'FIELD',
        attempts: 8,
        site: 'SITE',
        language: 'English',
        programs: 'Wuthering Waves',
        path: 'C:/logs/global-capture.log',
      })
      assert.ok(!rendered.includes('{{'), `${language}.${key}: interpolation failed`)
    }
    assert.equal(locale.native.gameFilter.split('|')[1], zh.native.gameFilter.split('|')[1])
  })

test('NSIS supports the same ten languages with English as fallback', () => {
  const config = JSON.parse(
    readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
  )
  const names: Record<string, string> = {
    'zh-CN': 'SimpChinese',
    'zh-TW': 'TradChinese',
    en: 'English',
    ja: 'Japanese',
    ko: 'Korean',
    de: 'German',
    es: 'Spanish',
    fr: 'French',
    pt: 'Portuguese',
    th: 'Thai',
  }
  assert.deepEqual(
    [...config.bundle.windows.nsis.languages].sort(),
    appLanguages.map((code) => names[code]).sort(),
  )
  assert.equal(config.bundle.windows.nsis.languages[0], 'English')
  assert.ok(config.bundle.windows.nsis.customLanguageFiles.Thai)
})
