import { tr } from '#src/i18n/index.ts'
import { exportPayload, parseAccountView, type AchievementView } from './data.ts'
import type { AchievementCatalog } from './model.ts'
import { isTauri } from '#src/lib/environment.ts'
import { parseAccount, type AccountData } from './account.ts'

export const defaultArchiveKey = 'default'

type Archive = { key: string; uid: string | null; capturedAt: string }
type StoredArchive = Pick<Archive, 'capturedAt'>

export function archiveKey(uid: string | null) {
  return uid ? `uid:${uid}` : defaultArchiveKey
}

export function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open('wwbox-achievements', 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('exports')
    request.result.createObjectStore('accounts')
  }
  return read(request).then((db) => {
    db.onversionchange = () => db.close()
    return db
  })
}

export async function withArchives<T>(
  mode: IDBTransactionMode,
  action: (accounts: IDBObjectStore, meta: IDBObjectStore) => Promise<T>,
) {
  const db = await openDatabase().catch(() => {
    throw new Error(tr('ui.storageOpenError'))
  })
  try {
    const tx = db.transaction(['accounts', 'exports'], mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(new Error(tr('ui.storageSaveError')))
    })
    const [result] = await Promise.all([
      action(tx.objectStore('accounts'), tx.objectStore('exports')).catch((error: unknown) => {
        if (mode === 'readwrite' && !tx.error) tx.abort()
        throw error
      }),
      done,
    ])
    return result
  } finally {
    db.close()
  }
}

async function readArchiveState(accounts: IDBObjectStore, meta: IDBObjectStore) {
  const [selectedKey, keys, records] = await Promise.all([
    read(meta.get('active')) as Promise<string | undefined>,
    read(accounts.getAllKeys()) as Promise<string[]>,
    read(accounts.getAll()) as Promise<StoredArchive[]>,
  ])
  const archives: Archive[] = records.map(({ capturedAt }, index) => ({
    key: keys[index],
    uid: keys[index] === defaultArchiveKey ? null : keys[index].slice(4),
    capturedAt,
  }))
  const activeKey = selectedKey ?? defaultArchiveKey
  const raw = records[keys.indexOf(activeKey)]
  return {
    archives,
    selectedKey,
    activeKey: raw === undefined ? defaultArchiveKey : activeKey,
    raw,
  }
}

let migration: Promise<void> | undefined
async function nativeRecords(): Promise<Record<string, AccountData>> {
  const { host } = await import('#src/platform/bridge.ts')
  await (migration ??= migrateNativeArchives().catch((error: unknown) => {
    migration = undefined
    throw error
  }))
  return JSON.parse(await host.archivesRead()) as Record<string, AccountData>
}
async function migrateNativeArchives() {
  const migrated = await withArchives('readonly', (_, meta) =>
    read(meta.get('native-archives-migrated')),
  )
  if (migrated) return
  const previous = await withArchives('readonly', (accounts) => read(accounts.getAll()))
  if (previous.length) {
    const { host } = await import('#src/platform/bridge.ts')
    const records = JSON.parse(await host.archivesRead()) as Record<string, AccountData>
    for (const raw of previous) {
      const data = parseAccount(raw)
      const key = archiveKey(data.uid)
      if (!records[key] || Date.parse(data.capturedAt) >= Date.parse(records[key].capturedAt)) {
        await host.archiveWrite(JSON.stringify(data))
        records[key] = data
      }
    }
  }
  await withArchives('readwrite', async (accounts, meta) => {
    accounts.clear()
    await read(meta.put(true, 'native-archives-migrated'))
  })
}
export async function setActiveArchive(key: string) {
  await withArchives('readwrite', (_, meta) => read(meta.put(key, 'active')))
}

// Native capture has already committed the account. Browser previews copy their
// simulated result into browser storage, which remains their archive backend.
export async function selectCapturedArchive(uid: string) {
  const key = archiveKey(uid)
  if (isTauri) {
    await setActiveArchive(key)
    return
  }
  const { host } = await import('#src/platform/bridge.ts')
  const data = parseAccount(JSON.parse(await host.archivesRead())[key])
  await withArchives('readwrite', async (accounts, meta) => {
    accounts.put(data, key)
    await read(meta.put(key, 'active'))
  })
}

async function nativeArchiveState(records: Record<string, AccountData>, select?: string) {
  if (select !== undefined) {
    if (select !== defaultArchiveKey && !records[select])
      throw new Error(tr('ui.archiveSwitchError'))
    await setActiveArchive(select)
  }
  const selected =
    select ??
    ((await withArchives('readonly', (_, meta) => read(meta.get('active')))) as string | undefined)
  const activeKey = selected && records[selected] ? selected : defaultArchiveKey
  return {
    archives: Object.entries(records).map(([key, data]) => ({
      key,
      uid: data.uid,
      capturedAt: data.capturedAt,
    })),
    selectedKey: selected,
    activeKey,
    raw: records[activeKey],
  }
}

export async function readArchives(select?: string) {
  if (isTauri) return nativeArchiveState(await nativeRecords(), select)
  return withArchives(select === undefined ? 'readonly' : 'readwrite', async (accounts, meta) => {
    if (select !== undefined) {
      if (select !== defaultArchiveKey && (await read(accounts.getKey(select))) === undefined)
        throw new Error(tr('ui.archiveSwitchError'))
      meta.put(select, 'active')
    }
    return readArchiveState(accounts, meta)
  })
}

export async function saveArchive(data: AchievementView, approvedTime?: string, fromShare = false) {
  function needsApproval(previous: StoredArchive) {
    return (
      approvedTime !== previous.capturedAt &&
      (fromShare || Date.parse(data.capturedAt) < Date.parse(previous.capturedAt))
    )
  }
  if (isTauri) {
    const previous = (await nativeRecords())[archiveKey(data.uid)]
    if (previous && needsApproval(previous)) return { conflict: previous.capturedAt }
    const { host } = await import('#src/platform/bridge.ts')
    await host.archiveWrite(JSON.stringify(exportPayload(data)))
    await setActiveArchive(archiveKey(data.uid))
    return { conflict: null }
  }
  return withArchives('readwrite', async (accounts, meta) => {
    const key = archiveKey(data.uid)
    const previous = (await read(accounts.get(key))) as StoredArchive | undefined
    if (previous && needsApproval(previous)) return { conflict: previous.capturedAt } as const

    accounts.put(exportPayload(data), key)
    meta.put(key, 'active')
    return { conflict: null } as const
  })
}

export async function deleteArchive(key: string) {
  if (isTauri) {
    const { host } = await import('#src/platform/bridge.ts')
    await host.archiveDelete(key)
    await withArchives('readwrite', async (_, meta) => {
      await read(meta.put(defaultArchiveKey, 'active'))
    })
    return
  }
  return withArchives('readwrite', async (accounts, meta) => {
    if (key !== defaultArchiveKey && !key.startsWith('uid:'))
      throw new Error(tr('common.deleteArchiveError'))
    accounts.delete(key)
    meta.put(defaultArchiveKey, 'active')
  })
}

export async function editArchive(
  key: string,
  initial: AchievementView,
  edit: (data: AchievementView) => AchievementView,
  catalog?: AchievementCatalog,
) {
  if (isTauri) {
    const records = await nativeRecords()
    const raw = records[key]
    if (!raw && key !== defaultArchiveKey) throw new Error(tr('ui.archiveSwitchError'))
    const data = edit(raw ? parseAccountView(raw, catalog) : initial)
    const { host } = await import('#src/platform/bridge.ts')
    const updated = exportPayload(data)
    await host.archiveWrite(JSON.stringify(updated))
    records[key] = updated
    return nativeArchiveState(records)
  }
  return withArchives('readwrite', async (accounts, meta) => {
    const raw = await read(accounts.get(key))
    if (raw === undefined && key !== defaultArchiveKey) throw new Error(tr('ui.archiveSwitchError'))
    const data = edit(raw === undefined ? initial : parseAccountView(raw, catalog))
    accounts.put(exportPayload(data), key)
    return readArchiveState(accounts, meta)
  })
}
