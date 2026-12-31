import { usePreferencesStore } from '#src/stores/preferences.ts'
import { imageUrl } from './image-cdn.ts'
import type { ImageFolder } from './image-path.ts'

export function useImageUrl() {
  const language = usePreferencesStore((state) => state.language)
  return (url: string, folder: ImageFolder = 'images') => imageUrl(url, language, folder)
}
