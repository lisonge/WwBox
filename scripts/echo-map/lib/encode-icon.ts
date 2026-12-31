import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const ffmpeg = promisify(execFile)

export async function encodeIcon(file: string, kind: 'echo' | 'item' | 'sonata') {
  const size = kind === 'echo' ? 96 : 64
  const options =
    kind === 'sonata'
      ? ['-lossless', '1']
      : [
          '-vf',
          'scale=' + size + ':' + size + ':force_original_aspect_ratio=decrease:flags=lanczos',
          '-quality',
          '80',
        ]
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
      'libwebp',
      ...options,
      '-f',
      'webp',
      'pipe:1',
    ],
    { encoding: 'buffer' },
  )
  return stdout
}
