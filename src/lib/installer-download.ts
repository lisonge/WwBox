import type { AppLanguage } from '#src/i18n/index.ts'

export type InstallerProgress =
  | { status: 'downloading'; version: string; received: number; total: number | null }
  | { status: 'verifying'; version: string }

export class InvalidInstaller extends Error {}

// The published npm package uses short, regular tar entries. Never extract other paths.
function readInstaller(tar: Uint8Array<ArrayBuffer>) {
  const decoder = new TextDecoder()
  const field = (start: number, size: number) =>
    decoder.decode(tar.subarray(start, start + size)).split('\0')[0]
  for (let offset = 0; offset + 512 <= tar.length && tar[offset];) {
    const octal = field(offset + 124, 12).trim()
    if (!/^[0-7]+$/.test(octal)) break
    const size = parseInt(octal, 8)
    const start = offset + 512
    if (start + size > tar.length) break
    if (field(offset, 100) === 'package/dist/setup.exe' && !tar[offset + 345]) {
      const type = tar[offset + 156]
      if ((type !== 0 && type !== 48) || size < 2 || field(start, 2) !== 'MZ') break
      return new Blob([tar.subarray(start, start + size)], { type: 'application/octet-stream' })
    }
    offset = start + Math.ceil(size / 512) * 512
  }
  throw new InvalidInstaller('Missing or invalid setup.exe')
}

export async function downloadInstaller(
  language: AppLanguage,
  signal: AbortSignal,
  report: (progress: InstallerProgress) => void,
) {
  const registry =
    language === 'zh-CN' ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org'
  const metadata = await fetch(`${registry}/wwbox-setup/latest`, { signal })
  if (!metadata.ok) throw new Error(`Installer metadata returned HTTP ${metadata.status}`)
  const { name, version, updateManifest, dist } = await metadata.json()
  if (
    name !== 'wwbox-setup' ||
    typeof version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    updateManifest?.schemaVersion !== 2 ||
    updateManifest.version !== version ||
    updateManifest.installer !== 'nsis' ||
    typeof dist?.tarball !== 'string' ||
    !dist.tarball.startsWith(`${registry}/wwbox-setup/-/`) ||
    !dist.integrity?.startsWith('sha512-')
  )
    throw new InvalidInstaller('Invalid installer metadata')

  let received = 0
  report({ status: 'downloading', version, received, total: null })
  const response = await fetch(dist.tarball, { signal })
  if (!response.ok || !response.body) throw new Error(`Installer returned HTTP ${response.status}`)
  const total = Number(response.headers.get('Content-Length')) || null
  const stream = response.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength
        report({ status: 'downloading', version, received, total })
        controller.enqueue(chunk)
      },
    }),
  )
  const archive = await new Response(stream).arrayBuffer()
  report({ status: 'verifying', version })
  const digest = await crypto.subtle.digest('SHA-512', archive)
  if ('sha512-' + btoa(String.fromCharCode(...new Uint8Array(digest))) !== dist.integrity)
    throw new InvalidInstaller('Installer integrity mismatch')

  const tar = new Blob([archive]).stream().pipeThrough(new DecompressionStream('gzip'), { signal })
  const blob = readInstaller(new Uint8Array(await new Response(tar).arrayBuffer()))
  return { name: `WwBox_${version}_x64-setup.exe`, blob }
}
