import { archiveKey, defaultArchiveKey } from '#src/core/accounts/identity.ts'
import { read, withArchives, setActiveArchive } from '#src/platform/browser/database.ts'
import { isTauri, isMockHost } from '#src/lib/environment.ts'
import { nativeQuestFiles, writeQuests, deleteQuests } from '#src/platform/tauri/archives.ts'
import { parseQuestArchive, rawProgress, type QuestFile } from '#src/core/accounts/quests.ts'
import { loadQuestCatalog } from '#src/core/catalog/quests.ts'
import { applyEdit, type Edit, type EditResult } from '#src/core/capture/quests.ts'

const prefix = 'quests:'
const native = isTauri || isMockHost

function decode(key: string, value: unknown, questIndex: number[]): QuestFile {
  const file = parseQuestArchive(value, questIndex)
  if (archiveKey(file.uid) !== key) throw Error('Quest archive UID mismatch')
  return file
}

async function localFiles() {
  return withArchives('readonly', async (_, meta) => {
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff')
    const [keys, values] = await Promise.all([
      read(meta.getAllKeys(range)),
      read(meta.getAll(range)),
    ])
    return keys.map((k, i) => [String(k).slice(prefix.length), values[i]] as const)
  })
}

export async function readQuestFiles() {
  const [files, catalog] = await Promise.all([
    native ? nativeQuestFiles() : localFiles(),
    loadQuestCatalog(),
  ])
  const snapshots = new Map(
    files.map(([key, value]) => [key, decode(key, value, catalog.index)] as const),
  )
  return { snapshots, catalog }
}

export async function deleteQuestArchive(key: string) {
  if (native) {
    await deleteQuests(key)
    await setActiveArchive(defaultArchiveKey)
    return
  }
  await withArchives('readwrite', async (_, meta) => {
    meta.delete(prefix + key)
    meta.put(defaultArchiveKey, 'active')
  })
}

export async function writeQuestProgress(key: string, edit: Edit): Promise<EditResult> {
  const catalog = await loadQuestCatalog()
  const update = (stored: unknown) =>
    applyEdit(
      key,
      stored === undefined ? undefined : decode(key, stored, catalog.index),
      edit,
      catalog,
    )
  if (native) {
    const next = update(new Map(await nativeQuestFiles()).get(key))
    if (!next.file) return next
    const data = rawProgress(next.file)
    await writeQuests(data)
    if ('data' in edit) await setActiveArchive(key)
    return { file: data }
  }
  return withArchives('readwrite', async (_, meta) => {
    const stored = await read(meta.get(prefix + key))
    const next = update(stored)
    if (next.file) {
      meta.put(next.file, prefix + key)
      if ('data' in edit) meta.put(key, 'active')
    }
    return next
  })
}
