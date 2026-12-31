import { execFile } from 'node:child_process'
import { globSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { projectPath } from './lib/files.ts'
import { assets, imageHash, imageRoot as root, saveImages } from './lib/images.ts'
import { readUploadCredentials, uploadImage } from './lib/tile-upload.ts'

const cache = projectPath('artifacts', 'map-tile-upload')
const urls = new Map(Object.values(assets).map(({ sha256, url }) => [sha256, url]))
const ffmpeg = promisify(execFile)
async function toPng(file: string) {
  const { stdout } = await ffmpeg(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      file,
      '-frames:v',
      '1',
      '-c:v',
      'png',
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 },
  )
  return stdout
}

const files = globSync(['echo-map/icons/*/*.webp', 'achievement-icons/*.webp'], {
  cwd: root,
  exclude: ['achievement-icons/role-*.webp'],
})
  .map((file) => file.replaceAll('\\', '/'))
  .sort()
if (!files.length) throw Error('No local game images to publish')
const tasks = new Map<string, { file: string; paths: string[] }>()
for (const path of files) {
  const file = join(root, path)
  const sha256 = imageHash(await readFile(file))
  const url = urls.get(sha256)
  if (url) {
    assets[path] = { sha256, url }
    continue
  }
  const task = tasks.get(sha256)
  if (task) task.paths.push(path)
  else tasks.set(sha256, { file, paths: [path] })
}
console.log('Local images:', files.length, 'new unique images:', tasks.size)
if (tasks.size) {
  const credentials = await readUploadCredentials()
  const jobs = tasks.entries()
  let completed = 0
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      for (const [sha256, { file, paths }] of jobs) {
        const webp = paths[0].startsWith('echo-map/icons/echo/')
        const bytes = webp ? await readFile(file) : await toPng(file)
        const url = await uploadImage(bytes, webp ? 'webp' : 'png', credentials, cache)
        for (const path of paths) assets[path] = { sha256, url }
        if (++completed % 25 === 0) console.log('Verified', completed, '/', tasks.size)
      }
    }),
  )
}
await saveImages()
console.log('Published image mappings:', Object.keys(assets).length)
