export const kuroImageRoot = 'https://prod-alicdn-community.kurobbs.com/forum/'
export type ImageFolder = 'images' | 'icons' | 'tiles'

export function imagePath(url: string, folder: ImageFolder) {
  const name = url.slice(kuroImageRoot.length)
  if (!url.startsWith(kuroImageRoot) || !/^[\w-]+\.(png|webp)$/.test(name))
    throw Error('Unexpected image URL: ' + url)
  return folder + '/' + (folder === 'icons' ? name.replace(/\.png$/, '.webp') : name)
}
