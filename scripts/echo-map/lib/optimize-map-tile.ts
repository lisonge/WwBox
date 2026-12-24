import { execFileSync } from 'node:child_process'
import { PNG } from 'pngjs'

export function optimizeMapTile(bytes: Buffer): Buffer {
  const image = PNG.sync.read(bytes)
  if (image.width !== 1024 || image.height !== 1024)
    throw new Error('Expected a 1024×1024 PNG tile')
  return execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-pix_fmt',
      'bgra',
      '-quality',
      '75',
      '-compression_level',
      '6',
      '-f',
      'webp',
      'pipe:1',
    ],
    { input: bytes, maxBuffer: 4 * 1024 * 1024 },
  )
}
