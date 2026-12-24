import snapshot from '#src/data/image-revision.json' with { type: 'json' }
import type { AppLanguage } from '#src/i18n/resources.ts'
import { imagePath, kuroImageRoot, type ImageFolder } from './image-path.ts'

export const imageCdnRoot = `https://cdn.jsdelivr.net/gh/lisonge/WwBox@${snapshot.revision}/`

export function imageUrl(url: string, language: AppLanguage, folder: ImageFolder = 'images') {
  if (!url) return url
  if (language !== 'zh-CN')
    return url.startsWith(kuroImageRoot) ? imageCdnRoot + imagePath(url, folder) : url
  // Map localization can run again on an already localized dataset.
  if (!url.startsWith(imageCdnRoot)) return url
  const name = url.slice(url.lastIndexOf('/') + 1)
  return kuroImageRoot + (folder === 'icons' ? name.replace(/\.webp$/, '.png') : name)
}
