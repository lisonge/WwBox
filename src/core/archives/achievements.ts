import { tr } from '#src/i18n/index.ts'
import { read, withArchives, setActiveArchive } from '#src/platform/browser/database.ts'
import { archiveKey, defaultArchiveKey } from '#src/core/accounts/identity.ts'
import { isTauri } from '#src/lib/environment.ts'
import type { AccountData } from '#src/core/accounts/achievements.ts'
import { nativeRecords, writeAchievement, deleteAchievement } from '#src/platform/tauri/archives.ts'

type StoredArchive = Pick<AccountData, 'capturedAt'>

function archiveState(records: Record<string, AccountData>, selectedKey?: string) {
  const activeKey = selectedKey && records[selectedKey] ? selectedKey : defaultArchiveKey
  return {
    archives: Object.entries(records).map(([key, { capturedAt }]) => ({ key, capturedAt })),
    selectedKey,
    activeKey,
    raw: records[activeKey] as AccountData | undefined,
  }
}

async function readArchiveState(accounts: IDBObjectStore, meta: IDBObjectStore) {
  const [selectedKey, keys, records] = await Promise.all([
    read(meta.get('active')) as Promise<string | undefined>,
    read(accounts.getAllKeys()) as Promise<string[]>,
    read(accounts.getAll()) as Promise<AccountData[]>,
  ])
  return archiveState(Object.fromEntries(keys.map((key, i) => [key, records[i]])), selectedKey)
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
  return archiveState(records, selected)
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

export async function saveArchive(data: AccountData, approvedTime?: string, fromShare = false) {
  function needsApproval(previous: StoredArchive) {
    return (
      approvedTime !== previous.capturedAt &&
      (fromShare || Date.parse(data.capturedAt) < Date.parse(previous.capturedAt))
    )
  }
  if (isTauri) {
    const previous = (await nativeRecords())[archiveKey(data.uid)]
    if (previous && needsApproval(previous)) return { conflict: previous.capturedAt }
    await writeAchievement(data)
    await setActiveArchive(archiveKey(data.uid))
    return { conflict: null }
  }
  return withArchives('readwrite', async (accounts, meta) => {
    const key = archiveKey(data.uid)
    const previous = (await read(accounts.get(key))) as StoredArchive | undefined
    if (previous && needsApproval(previous)) return { conflict: previous.capturedAt } as const

    accounts.put(data, key)
    meta.put(key, 'active')
    return { conflict: null } as const
  })
}

export async function deleteArchive(key: string) {
  if (isTauri) {
    await deleteAchievement(key)
    await setActiveArchive(defaultArchiveKey)
    return
  }
  return withArchives('readwrite', async (accounts, meta) => {
    if (key !== defaultArchiveKey && !key.startsWith('uid:'))
      throw new Error(tr('common.deleteArchiveError'))
    accounts.delete(key)
    meta.put(defaultArchiveKey, 'active')
  })
}

export async function editArchive(key: string, edit: (stored?: AccountData) => AccountData) {
  if (isTauri) {
    const records = await nativeRecords()
    const raw = records[key]
    if (!raw && key !== defaultArchiveKey) throw new Error(tr('ui.archiveSwitchError'))
    const updated = edit(raw)
    await writeAchievement(updated)
    records[key] = updated
    return nativeArchiveState(records)
  }
  return withArchives('readwrite', async (accounts, meta) => {
    const raw = await read(accounts.get(key))
    if (raw === undefined && key !== defaultArchiveKey) throw new Error(tr('ui.archiveSwitchError'))
    accounts.put(edit(raw), key)
    return readArchiveState(accounts, meta)
  })
}
