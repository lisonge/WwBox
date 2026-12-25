import { createDecipheriv, createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { projectPath, writeJson } from '../files.ts'
import { gameClient, MAP_PAK_NAME, mountedMapPatches } from './client.ts'

export { MAP_PAK_NAME }

// Pinned community entry key/IV used only for the AES-256-CBC encrypted publisher JSON.
// This key cannot decrypt PAK archives or ConfigDB SQLite entries.
// Rotate only by pinning a verified source and cross-checking IndexSha1 against ManifestResource.txt.
export const ENTRY_KEY_BASE64 = 't+AEu5SGdpz06tomonajLMau9AJgmyTvVhz9VtGf1+0='
export const ENTRY_IV_BASE64 = 'fprc5lBWADQB7tim0R2JxQ=='
export const KEY_PROVENANCE = {
  repository: 'Yumeo0/mornye-tools',
  commit: '4591ef24949688ec9835bf910a204d6bbc4b339c',
  file: 'src-tauri/crates/game-client/src/discovery.rs',
  lines: '29-30',
  blobSha256: 'da9918d1a4ef286add40d78d40b433346e8e4790ca2bfcde6c392dd24b75c7fd',
} as const

export const DEFAULT_BOOTSTRAP_URL =
  'https://aki-config-aliyun.aki-game.com/l2ptDfJ2fUk3OZtFu3FKZOiJEu92Y3Jt/index.json'
export const DEFAULT_STATE_PATH = 'scripts/echo-map/state/hot-update.json'
export const MAX_CONFIG_BYTES = 16 * 1024 * 1024

const SHA1_PATTERN = /^[0-9A-F]{40}$/
const VERSION_PATTERN = /^\d+(?:\.\d+)+$/
const RES_URI_PATTERN = /^[A-Za-z0-9_-]+$/
const NETWORK_TIMEOUT_MS = 20_000

export type ConfirmedStatus = 'NO_CHANGE' | 'CONFIG_ONLY' | 'RESOURCE_UPDATED' | 'MAP_RELEVANT'
export type HotUpdateStatus = ConfirmedStatus | 'KEY_ROTATION_REQUIRED' | 'VERIFY_FAILED'

export interface HotUpdateState {
  checkedAt: string
  resUri: string
  etag: string | null
  lastModified: string | null
  packageVersion: string
  changeList: string
  configUpdateTime: number
  resourceVersion: string
  manifestSha1: string
  pakchunk43Hash: string
  pakchunk43Size: number
  status: ConfirmedStatus
  keyProvenance: typeof KEY_PROVENANCE
}

export interface OfficialConfig {
  PackageVersion: string
  ChangeList: string
  UpdateTime: number
  ResVersions: {
    resource: {
      Name: string
      Version: string
      IndexSha1: Record<string, string>
    }
  }
}

export interface PatchFile {
  Name: string
  Size: number
  Hash: string
}

export interface ResourceManifest {
  Version: string
  DiffPatch: { PatchFiles: PatchFile[] }
}

export interface FetchLike {
  (url: string, init?: RequestInit): Promise<Response>
}

export interface CheckOptions {
  client?: string
  statePath?: string
  bootstrapUrl?: string
  resUri?: string
  knownEtag?: string
  now?: () => string
  fetchImpl?: FetchLike
  writeState?: boolean
}

interface RemoteResult {
  status: HotUpdateStatus
  previous: HotUpdateState | null
  state: HotUpdateState | null
  message: string
}

interface LocalGame {
  status: 'NOT_FOUND' | 'UNAVAILABLE' | 'VERSION_MISMATCH' | 'PATCH_MISMATCH' | 'CURRENT'
  resourceVersion: string | null
}

export interface CheckResult extends RemoteResult {
  localGame: LocalGame | null
  echoUpdateRequired: boolean
}

export function sha1Hex(input: Uint8Array | string): string {
  return createHash('sha1').update(input).digest('hex').toUpperCase()
}

export function md5Hex(input: Uint8Array | string): string {
  return createHash('md5').update(input).digest('hex').toLowerCase()
}

export function normalizeEtag(etag: string | null | undefined): string | null {
  if (!etag) return null
  return etag.replace(/^W\//, '').replace(/^"|"$/g, '').toLowerCase()
}

/** Strict Base64 -> AES-256-CBC -> PKCS#7 -> JSON object; plaintext is intentionally rejected. */
export function decodeEncryptedJson(
  raw: Uint8Array | string,
  keyBase64 = ENTRY_KEY_BASE64,
  ivBase64 = ENTRY_IV_BASE64,
): Record<string, unknown> {
  const text = (typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'))
    .replace(/^\uFEFF/, '')
    .trim()
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new Error('Publisher payload is not strict Base64')
  }
  const cipher = Buffer.from(text, 'base64')
  if (cipher.toString('base64') !== text) throw new Error('Non-canonical Base64 payload')
  if (cipher.length === 0 || cipher.length % 16 !== 0) throw new Error('Invalid AES block length')

  const key = Buffer.from(keyBase64, 'base64')
  const iv = Buffer.from(ivBase64, 'base64')
  if (key.length !== 32 || iv.length !== 16) throw new Error('Invalid AES key or IV')

  const decipher = createDecipheriv('aes-256-cbc', key, iv)
  decipher.setAutoPadding(false)
  const padded = Buffer.concat([decipher.update(cipher), decipher.final()])
  const pad = padded[padded.length - 1]
  if (pad < 1 || pad > 16 || !padded.subarray(padded.length - pad).equals(Buffer.alloc(pad, pad))) {
    throw new Error('Invalid PKCS#7 padding')
  }

  const value: unknown = JSON.parse(padded.subarray(0, padded.length - pad).toString('utf8'))
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Decrypted payload is not a JSON object')
  }
  return value as Record<string, unknown>
}

export function parseOfficialConfig(obj: Record<string, unknown>): OfficialConfig {
  const { PackageVersion, ChangeList, UpdateTime, ResVersions } = obj
  if (typeof PackageVersion !== 'string' || !VERSION_PATTERN.test(PackageVersion)) {
    throw new Error('Missing or invalid PackageVersion')
  }
  if (typeof ChangeList !== 'string' || !/^\d+$/.test(ChangeList)) {
    throw new Error('Missing or invalid ChangeList')
  }
  if (typeof UpdateTime !== 'number' || !Number.isFinite(UpdateTime)) {
    throw new Error('Missing or invalid UpdateTime')
  }
  if (!ResVersions || typeof ResVersions !== 'object' || Array.isArray(ResVersions)) {
    throw new Error('Missing ResVersions')
  }
  const resource = (ResVersions as Record<string, unknown>).resource
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
    throw new Error('Missing ResVersions.resource')
  }
  const { Version, IndexSha1 } = resource as Record<string, unknown>
  if (typeof Version !== 'string' || !VERSION_PATTERN.test(Version)) {
    throw new Error('Missing or invalid ResVersions.resource.Version')
  }
  if (!IndexSha1 || typeof IndexSha1 !== 'object' || Array.isArray(IndexSha1)) {
    throw new Error('Missing ResVersions.resource.IndexSha1')
  }
  const sha1 = (IndexSha1 as Record<string, unknown>)[Version]
  if (typeof sha1 !== 'string' || !SHA1_PATTERN.test(sha1)) {
    throw new Error(`Missing or invalid IndexSha1[${Version}]`)
  }
  return {
    PackageVersion,
    ChangeList,
    UpdateTime,
    ResVersions: {
      resource: {
        Name: 'resource',
        Version,
        IndexSha1: IndexSha1 as Record<string, string>,
      },
    },
  }
}

export function decodeOfficialConfig(
  raw: Uint8Array | string,
  keyBase64?: string,
  ivBase64?: string,
): OfficialConfig {
  return parseOfficialConfig(decodeEncryptedJson(raw, keyBase64, ivBase64))
}

export function manifestSha1Of(config: OfficialConfig): string {
  return config.ResVersions.resource.IndexSha1[config.ResVersions.resource.Version]
}

export function parsePatchSize(size: unknown): number {
  const text =
    typeof size === 'number'
      ? String(size)
      : typeof size === 'string'
        ? size.replace(/^__kr_long__/, '')
        : ''
  if (!/^\d+$/.test(text)) throw new Error(`Invalid patch file size: ${String(size)}`)
  return Number(text)
}

export function parseResourceManifest(obj: Record<string, unknown>): ResourceManifest {
  const { Version, DiffPatch } = obj
  if (typeof Version !== 'string' || !VERSION_PATTERN.test(Version)) {
    throw new Error('Missing or invalid manifest Version')
  }
  if (!DiffPatch || typeof DiffPatch !== 'object' || Array.isArray(DiffPatch)) {
    throw new Error('Missing DiffPatch')
  }
  const files = (DiffPatch as Record<string, unknown>).PatchFiles
  if (!Array.isArray(files)) throw new Error('Missing DiffPatch.PatchFiles')
  const PatchFiles: PatchFile[] = files.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('Invalid patch file entry')
    }
    const { Name, Size, Hash } = entry as Record<string, unknown>
    if (typeof Name !== 'string' || !Name) throw new Error('Invalid patch file Name')
    if (typeof Hash !== 'string' || !SHA1_PATTERN.test(Hash)) {
      throw new Error(`Invalid patch file Hash: ${Name}`)
    }
    return { Name, Size: parsePatchSize(Size), Hash }
  })
  return { Version, DiffPatch: { PatchFiles } }
}

export function decodeResourceManifest(
  raw: Uint8Array | string,
  keyBase64?: string,
  ivBase64?: string,
): ResourceManifest {
  return parseResourceManifest(decodeEncryptedJson(raw, keyBase64, ivBase64))
}

export function findMapPatch(manifest: ResourceManifest): PatchFile {
  const patch = manifest.DiffPatch.PatchFiles.find((file) => file.Name === MAP_PAK_NAME)
  if (!patch) throw new Error(`Missing ${MAP_PAK_NAME} in manifest`)
  return patch
}

/** Pure semantic classification; callers short-circuit on HTTP 304 before reaching this. */
export function classifyUpdate(
  previous: HotUpdateState | null,
  manifestSha1: string,
  mapPatch: PatchFile | null,
): ConfirmedStatus {
  if (!previous) return 'NO_CHANGE'
  if (manifestSha1 === previous.manifestSha1) return 'CONFIG_ONLY'
  if (!mapPatch) throw new Error('Map patch is required when the manifest SHA-1 changes')
  return mapPatch.Hash === previous.pakchunk43Hash ? 'RESOURCE_UPDATED' : 'MAP_RELEVANT'
}

interface IndexSource {
  resUri: string
  bases: string[]
}

async function requestBytes(
  url: string,
  fetchImpl: FetchLike,
  maxBytes = MAX_CONFIG_BYTES,
): Promise<Uint8Array> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}: ${url}`)
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > maxBytes) throw new Error(`Payload too large: ${url}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) throw new Error(`Payload too large: ${url}`)
  return bytes
}

interface HeadResult {
  status: number
  etag: string | null
  lastModified: string | null
}

async function requestHead(
  url: string,
  ifNoneMatch: string | null,
  fetchImpl: FetchLike,
  cacheBust: string,
): Promise<HeadResult> {
  const separator = url.includes('?') ? '&' : '?'
  const response = await fetchImpl(`${url}${separator}t=${cacheBust}`, {
    method: 'HEAD',
    headers: ifNoneMatch ? { 'If-None-Match': `"${normalizeEtag(ifNoneMatch)}"` } : {},
    signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
  })
  if (response.status !== 200 && response.status !== 304) {
    throw new Error(`HTTP ${response.status} ${response.statusText}: ${url}`)
  }
  return {
    status: response.status,
    etag: normalizeEtag(response.headers.get('etag')),
    lastModified: response.headers.get('last-modified'),
  }
}

async function discoverSources(
  fetchImpl: FetchLike,
  bootstrapUrl: string,
  resUriOverride: string | undefined,
  cacheBust: string,
): Promise<IndexSource> {
  const separator = bootstrapUrl.includes('?') ? '&' : '?'
  const raw = await requestBytes(`${bootstrapUrl}${separator}t=${cacheBust}`, fetchImpl)
  const index = decodeEncryptedJson(raw)
  const entry = index.default
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('Missing default section in bootstrap index')
  }
  const { ResUri, CdnUrl } = entry as Record<string, unknown>
  const resUri = resUriOverride ?? (typeof ResUri === 'string' ? ResUri : '')
  if (!RES_URI_PATTERN.test(resUri)) throw new Error(`Invalid ResUri: ${resUri}`)
  if (!Array.isArray(CdnUrl)) throw new Error('Missing CdnUrl in bootstrap index')
  const bases = CdnUrl.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return ''
    const url = (item as Record<string, unknown>).url
    if (typeof url !== 'string' || !/^https:\/\/.+\/$/.test(url)) return ''
    return `${url}${resUri}/Windows/`
  }).filter(Boolean)
  if (bases.length < 2) throw new Error('Need at least 2 CDN bases from bootstrap index')
  return { resUri, bases }
}

function failed(
  status: HotUpdateStatus,
  previous: HotUpdateState | null,
  error: unknown,
): RemoteResult {
  const reason = error instanceof Error ? error.message : String(error)
  return {
    status,
    previous,
    state: null,
    message: `Hot-update check ${status}: ${reason} (state preserved)`,
  }
}

async function inspectLocalGame(client: string, state: HotUpdateState): Promise<LocalGame> {
  if (!existsSync(client)) return { status: 'NOT_FOUND', resourceVersion: null }
  let resourceVersion = null
  try {
    const patch = mountedMapPatches(client).at(-1)
    if (!patch) return { status: 'UNAVAILABLE', resourceVersion }
    resourceVersion = patch.resourceVersion
    if (resourceVersion !== state.resourceVersion)
      return { status: 'VERSION_MISMATCH', resourceVersion }
    const file = await stat(patch.file)
    const matches = patch.hash === state.pakchunk43Hash && file.size === state.pakchunk43Size
    return { status: matches ? 'CURRENT' : 'PATCH_MISMATCH', resourceVersion }
  } catch {
    // An incomplete local installation must not invalidate a verified remote update.
    return { status: 'UNAVAILABLE', resourceVersion }
  }
}

export async function checkHotUpdate(options: CheckOptions = {}): Promise<CheckResult> {
  const remote = await checkRemoteUpdate(options)
  if (!remote.state) return { ...remote, localGame: null, echoUpdateRequired: false }
  const localGame = await inspectLocalGame(options.client ?? gameClient, remote.state)
  const echoUpdateRequired = remote.status === 'MAP_RELEVANT'
  let message =
    remote.message +
    ` | localResourceVersion=${localGame.resourceVersion ?? 'unknown'} | localGame=${localGame.status}`
  if (echoUpdateRequired) {
    const version = remote.state.resourceVersion
    const steps = {
      CURRENT: 'Run',
      NOT_FOUND: `Set WUWA_CLIENT to the Client directory of a game updated to ${version}, then run`,
      UNAVAILABLE: `Check WUWA_CLIENT and finish downloading game resources ${version}, then run`,
      VERSION_MISMATCH: `Update the local game to resource version ${version}, then run`,
      PATCH_MISMATCH: `Repair or update the local map patch for ${version}, then run`,
    }
    message += `\nEcho data update required. ${steps[localGame.status]} mise exec -- pnpm map:points`
  }
  return { ...remote, localGame, echoUpdateRequired, message }
}

async function checkRemoteUpdate(options: CheckOptions): Promise<RemoteResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? (() => new Date().toISOString())
  const statePath = projectPath(options.statePath ?? DEFAULT_STATE_PATH)
  const cacheBust = String(Date.now())
  let previous: HotUpdateState | null = null
  try {
    previous = JSON.parse(await readFile(statePath, 'utf8')) as HotUpdateState
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      return failed('VERIFY_FAILED', null, error)
    }
  }

  let sources: IndexSource
  try {
    sources = await discoverSources(
      fetchImpl,
      options.bootstrapUrl ?? DEFAULT_BOOTSTRAP_URL,
      options.resUri,
      cacheBust,
    )
  } catch (error) {
    const status =
      error instanceof Error && /Base64|AES|PKCS#7|JSON object/.test(error.message)
        ? 'KEY_ROTATION_REQUIRED'
        : 'VERIFY_FAILED'
    return failed(status, previous, error)
  }

  const knownEtag = normalizeEtag(options.knownEtag ?? previous?.etag)
  const configUrls = sources.bases.map((base) => `${base}config.json`)
  let heads: HeadResult[] = []
  try {
    heads = await Promise.all(
      configUrls.map((url) => requestHead(url, knownEtag, fetchImpl, cacheBust)),
    )
  } catch (error) {
    return failed('VERIFY_FAILED', previous, error)
  }

  const okHeads = heads.filter((head) => head.status === 200)
  if (okHeads.length === 0) {
    if (!previous) {
      return failed('VERIFY_FAILED', previous, new Error('304 without a baseline state'))
    }
    const state: HotUpdateState = {
      ...previous,
      checkedAt: now(),
      lastModified: heads.find((head) => head.lastModified)?.lastModified ?? previous.lastModified,
    }
    if (options.writeState !== false) await writeJson(statePath, state, { skipUnchanged: true })
    return {
      status: 'NO_CHANGE',
      previous,
      state,
      message: `Hot-update check NO_CHANGE (304) | resourceVersion=${state.resourceVersion} | manifestSha1=${state.manifestSha1}`,
    }
  }

  const etags = new Set(okHeads.map((head) => head.etag))
  if (etags.size !== 1 || okHeads.length < 2) {
    return failed('VERIFY_FAILED', previous, new Error('CDN ETag disagreement on config.json'))
  }
  const etag = [...etags][0]
  if (!etag) return failed('VERIFY_FAILED', previous, new Error('Missing ETag on config.json'))
  if (previous && etag === previous.etag) {
    const state: HotUpdateState = {
      ...previous,
      checkedAt: now(),
      lastModified: okHeads[0].lastModified ?? previous.lastModified,
    }
    if (options.writeState !== false) await writeJson(statePath, state, { skipUnchanged: true })
    return {
      status: 'NO_CHANGE',
      previous,
      state,
      message: `Hot-update check NO_CHANGE (etag unchanged) | resourceVersion=${state.resourceVersion} | manifestSha1=${state.manifestSha1}`,
    }
  }

  const configUrl = configUrls[heads.findIndex((head) => head.status === 200)]
  let configBytes: Uint8Array
  try {
    configBytes = await requestBytes(`${configUrl}?t=${cacheBust}`, fetchImpl)
  } catch (error) {
    return failed('VERIFY_FAILED', previous, error)
  }
  const bodyMd5 = md5Hex(configBytes)
  if (bodyMd5 !== etag) {
    return failed('VERIFY_FAILED', previous, new Error('config.json ETag does not match body MD5'))
  }

  let config: OfficialConfig
  try {
    config = parseOfficialConfig(decodeEncryptedJson(configBytes))
  } catch (error) {
    const status =
      previous && error instanceof Error && /Base64|AES|PKCS#7|JSON object/.test(error.message)
        ? 'KEY_ROTATION_REQUIRED'
        : 'VERIFY_FAILED'
    return failed(status, previous, error)
  }

  const manifestSha1 = manifestSha1Of(config)
  let mapPatch: PatchFile | null = null
  if (!previous || manifestSha1 !== previous.manifestSha1) {
    let loaded: ResourceManifest | null = null
    for (const base of sources.bases) {
      try {
        const url = `${base}${config.ResVersions.resource.Version}/ManifestResource.txt?t=${cacheBust}`
        const bytes = await requestBytes(url, fetchImpl)
        if (sha1Hex(bytes) !== manifestSha1) continue
        loaded = decodeResourceManifest(bytes)
        break
      } catch {
        // Try the next CDN mirror for this manifest.
      }
    }
    if (!loaded) {
      return failed(
        'VERIFY_FAILED',
        previous,
        new Error(`ManifestResource.txt SHA-1 mismatch for ${manifestSha1}`),
      )
    }
    try {
      mapPatch = findMapPatch(loaded)
    } catch (error) {
      return failed('VERIFY_FAILED', previous, error)
    }
  }

  const status = classifyUpdate(previous, manifestSha1, mapPatch)
  const state: HotUpdateState = {
    checkedAt: now(),
    resUri: sources.resUri,
    etag,
    lastModified: okHeads[0].lastModified,
    packageVersion: config.PackageVersion,
    changeList: config.ChangeList,
    configUpdateTime: config.UpdateTime,
    resourceVersion: config.ResVersions.resource.Version,
    manifestSha1,
    pakchunk43Hash: mapPatch?.Hash ?? previous?.pakchunk43Hash ?? '',
    pakchunk43Size: mapPatch?.Size ?? previous?.pakchunk43Size ?? 0,
    status,
    keyProvenance: KEY_PROVENANCE,
  }
  if (options.writeState !== false) await writeJson(statePath, state, { skipUnchanged: true })
  return {
    status,
    previous,
    state,
    message: `Hot-update check ${status} | resourceVersion=${state.resourceVersion} | changeList=${state.changeList} | manifestSha1=${state.manifestSha1} | pakchunk43=${state.pakchunk43Hash}`,
  }
}
