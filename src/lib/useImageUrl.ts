import { usePreferencesStore } from '#src/stores/preferences.ts'
import { imageUrl } from './image-cdn.ts'

export function useImageUrl() {
  const language = usePreferencesStore((state) => state.language)
  return (url: string) => imageUrl(url, language)
}
