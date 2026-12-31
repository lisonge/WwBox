import { readGameTable } from './echo-map/lib/local-resources.ts'

export async function readTexts(languages: string[], keys: Set<string>) {
  const tables = new Map<string, Map<string, string>>()
  // Read one language at a time. Keep only the catalog keys from the large text tables.
  for (const language of languages) {
    const table = new Map<string, string>()
    for (const part of ['multi_text', 'multi_text_1sthalf', 'multi_text_2ndhalf']) {
      const rows = await readGameTable<{ Id: string; Content: string | null }>(
        language + '-' + part,
        'Textmaps/' + language + '/' + part + '/MultiText.json',
      )
      for (const { Id, Content } of rows) {
        if (!keys.has(Id) || !Content?.trim()) continue
        if (table.has(Id) && table.get(Id) !== Content)
          throw Error('Conflicting game text: ' + language + ' ' + Id)
        table.set(Id, Content)
      }
    }
    tables.set(language, table)
  }
  return (titleKey: string, descriptionKey?: string) =>
    Object.fromEntries(
      languages.map((lang) => {
        const t = tables.get(lang)!
        return [
          lang,
          {
            title: t.get(titleKey) ?? null,
            ...(descriptionKey !== undefined ? { description: t.get(descriptionKey) ?? null } : {}),
          },
        ]
      }),
    ) as Record<string, { title: string | null; description?: string | null }>
}
