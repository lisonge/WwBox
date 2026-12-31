import { useCallback } from 'react'

const highlightName = 'search-match'

export function useSearchHighlight(text: string, query: string | readonly string[]) {
  return useCallback(
    (element: HTMLElement | null) => {
      const node = element?.firstChild
      if (!text || !query || !(node instanceof Text) || !CSS.highlights) return

      const normalized = text.toLocaleLowerCase()

      // Lowercasing can expand a character (for example, İ) into multiple code units.
      // Map matches back to the original text so the highlight still covers the right glyphs.
      const offsets: { start: number; end: number }[] = []
      if (normalized.length !== text.length) {
        let offset = 0
        for (const character of text) {
          const end = offset + character.length
          for (let index = 0; index < character.toLocaleLowerCase().length; index++) {
            offsets.push({ start: offset, end })
          }
          offset = end
        }
      }

      const ranges: StaticRange[] = []
      for (const term of typeof query === 'string' ? [query] : query) {
        if (!term) continue
        let start = normalized.indexOf(term)
        while (start !== -1) {
          const end = start + term.length
          // Keep the range on its text node when the dialog moves into the top layer.
          ranges.push(
            new StaticRange({
              startContainer: node,
              startOffset: offsets[start]?.start ?? start,
              endContainer: node,
              endOffset: offsets[end - 1]?.end ?? end,
            }),
          )
          start = normalized.indexOf(term, end)
        }
      }
      if (!ranges.length) return
      const highlight = CSS.highlights.get(highlightName) ?? new Highlight()
      for (const range of ranges) highlight.add(range)
      CSS.highlights.set(highlightName, highlight)

      return () => {
        for (const range of ranges) highlight.delete(range)
        if (!highlight.size) CSS.highlights.delete(highlightName)
      }
    },
    [text, query],
  )
}
