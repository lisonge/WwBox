import snapshot from '#src/data/image-revision.json' with { type: 'json' }
import type { AppLanguage } from '#src/i18n/resources.ts'
import { imagePath, kuroImageRoot, type ImageFolder } from './image-path.ts'

export const imageCdnRoot = `https://cdn.jsdelivr.net/gh/lisonge/WwBox@${snapshot.revision}/`

export function imageUrl(
  url: string,
  language: AppLanguage,
  folder: ImageFolder | 'png-icons' = 'images',
) {
  if (!url) return url
  if (language !== 'zh-CN')
    return url.startsWith(kuroImageRoot)
      ? imageCdnRoot + imagePath(url, folder === 'png-icons' ? 'icons' : folder)
      : url
  // Map localization can run again on an already localized dataset.
  if (!url.startsWith(imageCdnRoot)) return url
  const name = url.slice(url.lastIndexOf('/') + 1)
  return kuroImageRoot + (folder === 'png-icons' ? name.replace(/\.webp$/, '.png') : name)
}
