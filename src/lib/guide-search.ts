export function guideSearch(language: string, title: string, chineseTitle?: string) {
  const chinese = language === 'zh-Hans' || language === 'zh-Hant'
  const term = (chinese && chineseTitle) || title
  if (!term) return null
  return chinese
    ? {
        site: '哔哩哔哩',
        href: 'https://search.bilibili.com/all?' + new URLSearchParams({ keyword: '鸣潮 ' + term }),
      }
    : {
        site: 'Google',
        href:
          'https://www.google.com/search?' + new URLSearchParams({ q: 'Wuthering Waves ' + term }),
      }
}
