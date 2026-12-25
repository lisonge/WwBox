import assert from 'node:assert/strict'
import { createCipheriv } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  checkHotUpdate,
  classifyUpdate,
  decodeEncryptedJson,
  decodeOfficialConfig,
  decodeResourceManifest,
  ENTRY_IV_BASE64,
  ENTRY_KEY_BASE64,
  findMapPatch,
  MAP_PAK_NAME,
  manifestSha1Of,
  md5Hex,
  parsePatchSize,
  sha1Hex,
  type FetchLike,
  type HotUpdateState,
} from './lib/game/hot-update.ts'

const PAK_HASH = 'BBF9D5D3A8769C66E7FEC0DAF28FDE4FD4DDEF9E'
const MANIFEST_SHA1 = '92745EC565AC36FC44FD4C0984C72A6FDAAACA30'
const INDEX_SHA1 = '35DAC770CC1ABBA9F5373121621EC5AB84667BA1'
const DYNAMIC_RES_URI = 'dynResUri_01'

function encrypt(plain: string, keyBase64 = ENTRY_KEY_BASE64, ivBase64 = ENTRY_IV_BASE64): string {
  const cipher = createCipheriv(
    'aes-256-cbc',
    Buffer.from(keyBase64, 'base64'),
    Buffer.from(ivBase64, 'base64'),
  )
  return Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64')
}

function encryptBadPadding(plain: string): string {
  const cipher = createCipheriv(
    'aes-256-cbc',
    Buffer.from(ENTRY_KEY_BASE64, 'base64'),
    Buffer.from(ENTRY_IV_BASE64, 'base64'),
  )
  cipher.setAutoPadding(false)
  const data = Buffer.from(plain, 'utf8')
  const padLength = 16 - (data.length % 16)
  const bad = Buffer.concat([data, Buffer.alloc(padLength, 0x00)])
  return Buffer.concat([cipher.update(bad), cipher.final()]).toString('base64')
}

function makeConfig(resourceVersion: string, manifestSha1: string, launcherVersion = '4.0.9') {
  return {
    PackageVersion: '4.0.0',
    ChangeList: '10008204',
    CompatibleChangeLists: [],
    UpdateTime: 1798102550,
    ResVersions: {
      launcher: { Name: 'launcher', Version: launcherVersion, IndexSha1: {} },
      resource: {
        Name: 'resource',
        Version: resourceVersion,
        IndexSha1: { [resourceVersion]: manifestSha1 },
      },
    },
  }
}

function makeManifest(pakHash = PAK_HASH, version = '4.0.10') {
  return {
    Version: version,
    DiffPatch: {
      BaseFiles: [],
      PatchFiles: [
        { Name: MAP_PAK_NAME, Size: '__kr_long__17298339', Hash: pakHash },
        { Name: 'other.pak', Size: 123, Hash: '946E3CF00921F45D363B524750A44D745850506A' },
      ],
    },
  }
}

function makeIndex(resUri = DYNAMIC_RES_URI) {
  return {
    ModifyTime: 1797826415,
    default: {
      ResUri: resUri,
      CdnUrl: [
        { url: 'https://cdn-aliyun-cn-mc.aki-game.com/prod/client/', weight: '4700' },
        { url: 'https://cdn-qcloud-cn-mc.aki-game.com/prod/client/', weight: '2050' },
      ],
    },
  }
}

interface Server {
  configRaw: string
  manifestRaw: string
  indexRaw: string
  configEtag?: string
  etagByCdn?: string[]
}

function fakeFetch(server: Server): FetchLike {
  return (async (url: string, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string> | undefined
    if (url.includes('index.json')) {
      return new Response(server.indexRaw, { status: 200 })
    }
    if (url.includes('config.json')) {
      const index = url.includes('cdn-aliyun') ? 0 : 1
      const etag = server.etagByCdn?.[index] ?? server.configEtag ?? md5Hex(server.configRaw)
      if (headers?.['If-None-Match'] === `"${etag}"`) {
        return new Response(null, { status: 304, headers: { ETag: `"${etag}"` } })
      }
      return new Response(server.configRaw, {
        status: 200,
        headers: {
          ETag: `"${etag}"`,
          'Last-Modified': 'Thu, 24 Dec 2026 08:55:51 GMT',
          'x-cos-meta-md5': md5Hex(server.configRaw),
        },
      })
    }
    if (url.includes('ManifestResource.txt')) {
      return new Response(server.manifestRaw, { status: 200 })
    }
    return new Response(null, { status: 404 })
  }) as FetchLike
}

function serverWith(
  config: unknown,
  manifest: unknown,
  index: unknown = makeIndex(),
  declaredManifestSha1?: string,
): Server {
  const manifestRaw = encrypt(JSON.stringify(manifest))
  const cfg = structuredClone(config) as {
    ResVersions?: { resource?: { Version?: string; IndexSha1?: Record<string, string> } }
  }
  const version = cfg.ResVersions?.resource?.Version
  if (version && cfg.ResVersions?.resource?.IndexSha1) {
    cfg.ResVersions.resource.IndexSha1[version] = declaredManifestSha1 ?? sha1Hex(manifestRaw)
  }
  return {
    configRaw: encrypt(JSON.stringify(cfg)),
    manifestRaw,
    indexRaw: encrypt(JSON.stringify(index)),
  }
}

function baselineState(overrides: Partial<HotUpdateState> = {}): HotUpdateState {
  return {
    checkedAt: '2026-12-25T08:00:00.000Z',
    resUri: DYNAMIC_RES_URI,
    etag: md5Hex(encrypt(JSON.stringify(makeConfig('4.0.10', MANIFEST_SHA1)))),
    lastModified: 'Thu, 24 Dec 2026 08:55:51 GMT',
    packageVersion: '4.0.0',
    changeList: '10008204',
    configUpdateTime: 1798102550,
    resourceVersion: '4.0.10',
    manifestSha1: MANIFEST_SHA1,
    pakchunk43Hash: PAK_HASH,
    pakchunk43Size: 17298339,
    status: 'NO_CHANGE',
    keyProvenance: {
      repository: 'Yumeo0/mornye-tools',
      commit: '4591ef24949688ec9835bf910a204d6bbc4b339c',
      file: 'src-tauri/crates/game-client/src/discovery.rs',
      lines: '29-30',
      blobSha256: 'da9918d1a4ef286add40d78d40b433346e8e4790ca2bfcde6c392dd24b75c7fd',
    },
    ...overrides,
  }
}

test('strict AES-256-CBC envelope decrypts config and manifest and rejects bad inputs', () => {
  const config = makeConfig('4.0.10', MANIFEST_SHA1)
  const raw = encrypt(JSON.stringify(config))
  const parsed = decodeOfficialConfig(raw)
  assert.equal(manifestSha1Of(parsed), MANIFEST_SHA1)
  assert.equal(parsed.ResVersions.resource.Version, '4.0.10')

  const manifest = decodeResourceManifest(encrypt(JSON.stringify(makeManifest())))
  assert.equal(findMapPatch(manifest).Hash, PAK_HASH)
  assert.equal(findMapPatch(manifest).Size, 17298339)
  assert.equal(parsePatchSize('__kr_long__17298339'), 17298339)

  assert.throws(() => decodeEncryptedJson(JSON.stringify(config)), /not strict Base64/)
  assert.throws(() => decodeEncryptedJson(raw.slice(0, -4)), /Invalid AES block length/)
  assert.throws(() => decodeEncryptedJson(encryptBadPadding('{"a":1}')), /PKCS#7/)
  assert.throws(
    () => decodeOfficialConfig(encrypt(JSON.stringify({ PackageVersion: '4.0.0' }))),
    /ChangeList/,
  )
  assert.throws(
    () => decodeOfficialConfig(encrypt(JSON.stringify(makeConfig('4.0.10', 'bad')))),
    /IndexSha1/,
  )
})

test('classifyUpdate separates config-only, resource-only and map-relevant changes', () => {
  const previous = baselineState()
  assert.equal(classifyUpdate(null, MANIFEST_SHA1, null), 'NO_CHANGE')
  assert.equal(classifyUpdate(previous, MANIFEST_SHA1, null), 'CONFIG_ONLY')
  assert.equal(
    classifyUpdate(previous, INDEX_SHA1, { Name: MAP_PAK_NAME, Size: 1, Hash: PAK_HASH }),
    'RESOURCE_UPDATED',
  )
  assert.equal(
    classifyUpdate(previous, INDEX_SHA1, {
      Name: MAP_PAK_NAME,
      Size: 1,
      Hash: 'A'.repeat(40),
    }),
    'MAP_RELEVANT',
  )
  assert.throws(() => classifyUpdate(previous, INDEX_SHA1, null), /Map patch/)
})

test('checkHotUpdate runs full chain, establishes baseline and fast-paths on 304', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wwbox-hot-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const statePath = join(dir, 'hot-update.json')
  const server = serverWith(makeConfig('4.0.10', MANIFEST_SHA1), makeManifest())
  const fetchImpl = fakeFetch(server)

  const first = await checkHotUpdate({
    statePath,
    fetchImpl,
    now: () => '2026-12-25T08:10:00.000Z',
  })
  assert.equal(first.status, 'NO_CHANGE')
  assert.equal(first.state?.resourceVersion, '4.0.10')
  assert.equal(first.state?.manifestSha1, sha1Hex(server.manifestRaw))
  assert.equal(first.state?.pakchunk43Hash, PAK_HASH)
  assert.equal(first.state?.pakchunk43Size, 17298339)
  assert.equal(JSON.parse(await readFile(statePath, 'utf8')).status, 'NO_CHANGE')

  const second = await checkHotUpdate({
    statePath,
    fetchImpl,
    now: () => '2026-12-25T08:20:00.000Z',
  })
  assert.equal(second.status, 'NO_CHANGE')
  assert.equal(second.state?.checkedAt, '2026-12-25T08:20:00.000Z')
  assert.equal(second.state?.pakchunk43Hash, PAK_HASH)
})

test('checkHotUpdate discovers ResUri dynamically and classifies each change level', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wwbox-hot-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const statePath = join(dir, 'hot-update.json')

  // Config-only: ETag changed, but resource manifest SHA-1 unchanged.
  const configOnly = serverWith(makeConfig('4.0.10', MANIFEST_SHA1, '4.0.10'), makeManifest())
  await writeFile(
    statePath,
    JSON.stringify(
      baselineState({
        etag: md5Hex('previous-config'),
        manifestSha1: sha1Hex(configOnly.manifestRaw),
      }),
    ),
    'utf8',
  )
  const result1 = await checkHotUpdate({
    statePath,
    fetchImpl: fakeFetch(configOnly),
    now: () => '2026-12-25T08:30:00.000Z',
  })
  assert.equal(result1.status, 'CONFIG_ONLY')
  assert.equal(result1.echoUpdateRequired, false)
  assert.doesNotMatch(result1.message, /map:points/)
  assert.equal(result1.state?.resUri, DYNAMIC_RES_URI)
  assert.equal(result1.state?.pakchunk43Hash, PAK_HASH)
  assert.equal(result1.state?.etag, md5Hex(configOnly.configRaw))

  // Resource updated: manifest SHA-1 changed, but pakchunk43 hash stayed the same.
  const resourceOnly = serverWith(makeConfig('4.0.11', INDEX_SHA1), makeManifest())
  await writeFile(
    statePath,
    JSON.stringify(baselineState({ etag: md5Hex('previous-config'), manifestSha1: INDEX_SHA1 })),
    'utf8',
  )
  const result2 = await checkHotUpdate({
    statePath,
    fetchImpl: fakeFetch(resourceOnly),
    now: () => '2026-12-25T08:40:00.000Z',
  })
  assert.equal(result2.status, 'RESOURCE_UPDATED')
  assert.equal(result2.echoUpdateRequired, false)
  assert.doesNotMatch(result2.message, /map:points/)
  assert.equal(result2.state?.resourceVersion, '4.0.11')
  assert.equal(result2.state?.manifestSha1, sha1Hex(resourceOnly.manifestRaw))

  // Map relevant: pakchunk43 hash changed.
  const mapRelevant = serverWith(
    makeConfig('4.0.12', sha1Hex('manifest-4.0.12')),
    makeManifest('A'.repeat(40), '4.0.12'),
  )
  await writeFile(
    statePath,
    JSON.stringify(baselineState({ etag: md5Hex('previous-config'), manifestSha1: INDEX_SHA1 })),
    'utf8',
  )
  const result3 = await checkHotUpdate({
    statePath,
    fetchImpl: fakeFetch(mapRelevant),
    now: () => '2026-12-25T08:50:00.000Z',
  })
  assert.equal(result3.status, 'MAP_RELEVANT')
  assert.equal(result3.echoUpdateRequired, true)
  assert.equal(result3.state?.pakchunk43Hash, 'A'.repeat(40))
})

test('map update guidance follows the mounted local patch and keeps machine details out of state', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wwbox-hot-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const client = join(dir, 'Client')
  const statePath = join(dir, 'hot-update.json')
  const initial = baselineState()
  await writeFile(statePath, JSON.stringify(initial))
  const bytes = Buffer.from('new patch')
  const hash = sha1Hex(bytes)
  const manifest = makeManifest(hash, '4.0.11')
  manifest.DiffPatch.PatchFiles[0].Size = bytes.length
  const fetchImpl = fakeFetch(serverWith(makeConfig('4.0.11', INDEX_SHA1), manifest))
  const check = (writeState = false) => checkHotUpdate({ client, statePath, fetchImpl, writeState })

  const missing = await check()
  assert.equal(missing.status, 'MAP_RELEVANT')
  assert.equal(missing.localGame?.status, 'NOT_FOUND')
  assert.match(missing.message, /WUWA_CLIENT.*map:points/)

  const root = join(client, 'Saved/Resources/4.0.0')
  const mount = join(root, 'Mount/MountResource.txt')
  await mkdir(join(root, 'Mount'), { recursive: true })
  const mountPatch = async (version: string, digest: string) => {
    const path = 'Resource/' + version + '/' + MAP_PAK_NAME.slice(0, -4)
    const deleted = 'Resource/4.0.99/' + MAP_PAK_NAME.slice(0, -4)
    await writeFile(
      mount,
      `::Mount::\r\n${path},14,${digest},,\r\n::Del::\r\n${deleted},14,${hash},,`,
    )
  }
  await mkdir(join(root, 'Resource/4.0.11'), { recursive: true })
  await mountPatch('4.0.10', PAK_HASH)
  const outdated = await check()
  assert.deepEqual(outdated.localGame, { status: 'VERSION_MISMATCH', resourceVersion: '4.0.10' })
  assert.match(outdated.message, /Update the local game.*4\.0\.11.*map:points/)

  await mountPatch('4.0.11', hash)
  assert.equal((await check()).localGame?.status, 'UNAVAILABLE')
  const file = join(root, 'Resource/4.0.11', MAP_PAK_NAME)
  await writeFile(file, bytes.subarray(1))
  assert.equal((await check()).localGame?.status, 'PATCH_MISMATCH')
  await writeFile(file, bytes)
  await mountPatch('4.0.11', PAK_HASH)
  assert.equal((await check()).localGame?.status, 'PATCH_MISMATCH')
  assert.deepEqual(JSON.parse(await readFile(statePath, 'utf8')), initial)

  await mountPatch('4.0.11', hash)
  const ready = await check(true)
  assert.deepEqual(ready.localGame, { status: 'CURRENT', resourceVersion: '4.0.11' })
  assert.match(ready.message, /Echo data update required\. Run mise exec -- pnpm map:points/)
  const saved = JSON.parse(await readFile(statePath, 'utf8'))
  assert.equal(saved.resourceVersion, '4.0.11')
  assert.ok(!('localGame' in saved))
  const unchanged = await check()
  assert.equal(unchanged.status, 'NO_CHANGE')
  assert.equal(unchanged.echoUpdateRequired, false)
  assert.doesNotMatch(unchanged.message, /map:points/)
})

test('checkHotUpdate preserves state on verification failures and key rotation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'wwbox-hot-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const statePath = join(dir, 'hot-update.json')
  const initial = baselineState()
  await writeFile(statePath, JSON.stringify(initial), 'utf8')
  const good = serverWith(makeConfig('4.0.10', MANIFEST_SHA1), makeManifest())

  const mismatched = { ...good, configEtag: md5Hex('different-body') }
  assert.equal(
    (await checkHotUpdate({ statePath, fetchImpl: fakeFetch(mismatched) })).status,
    'VERIFY_FAILED',
  )

  const cdnDisagreement = { ...good, etagByCdn: [md5Hex(good.configRaw), md5Hex('other')] }
  assert.equal(
    (await checkHotUpdate({ statePath, fetchImpl: fakeFetch(cdnDisagreement) })).status,
    'VERIFY_FAILED',
  )

  const badManifest = serverWith(
    makeConfig('4.0.11', INDEX_SHA1),
    makeManifest(),
    makeIndex(),
    'B'.repeat(40),
  )
  assert.equal(
    (await checkHotUpdate({ statePath, fetchImpl: fakeFetch(badManifest) })).status,
    'VERIFY_FAILED',
  )

  const rotated = serverWith(makeConfig('4.0.11', INDEX_SHA1), makeManifest())
  rotated.configRaw = encrypt(
    JSON.stringify(makeConfig('4.0.11', INDEX_SHA1)),
    'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MDEyMzQ1Njc4OTA=',
    ENTRY_IV_BASE64,
  )
  const rotation = await checkHotUpdate({ statePath, fetchImpl: fakeFetch(rotated) })
  assert.equal(rotation.status, 'KEY_ROTATION_REQUIRED')
  assert.equal(rotation.state, null)
  assert.deepEqual(JSON.parse(await readFile(statePath, 'utf8')), initial)
})
