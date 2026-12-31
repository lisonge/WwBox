import { read, withArchives } from '#src/features/achievements/lib/archives.ts'
import { tr } from '#src/i18n/index.ts'

type CachedCatalog<T> = { version: string; format: number; data: T }

export function createProgressCatalog<T>({
  key,
  version,
  format,
  url,
  parse,
  errorKey,
}: {
  key: string
  version: string
  format: number
  url: string
  parse(input: unknown): T
  errorKey: string
}) {
  let catalog: T | undefined
  let pending: Promise<T> | undefined

  async function resolveCatalog() {
    const cached = await withArchives(
      'readonly',
      (_, meta) => read(meta.get(key)) as Promise<CachedCatalog<T> | undefined>,
    ).catch(() => undefined)
    if (cached?.version === version && cached.format === format) return cached.data
    const input = await fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status))
        return response.json()
      })
      .catch((cause: unknown) => {
        throw new Error(tr(errorKey), { cause })
      })
    const data = parse(input)
    // A failed cache write should not delay or prevent displaying the downloaded catalog.
    void withArchives('readwrite', (_, meta) =>
      read(meta.put({ version, format, data }, key)),
    ).catch(() => undefined)
    return data
  }

  function load(): Promise<T> {
    if (catalog !== undefined) return Promise.resolve(catalog)
    return (pending ??= resolveCatalog()
      .then((data) => (catalog = data))
      .finally(() => {
        pending = undefined
      }))
  }
  return { load, get: () => catalog }
}
