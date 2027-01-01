import { tr } from '#src/i18n/index.ts'

export function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open('wwbox-achievements', 2)
  request.onupgradeneeded = () => {
    const db = request.result
    if (!db.objectStoreNames.contains('exports')) db.createObjectStore('exports')
    if (!db.objectStoreNames.contains('accounts')) db.createObjectStore('accounts')
    if (!db.objectStoreNames.contains('extras')) db.createObjectStore('extras')
  }
  return read(request).then((db) => {
    db.onversionchange = () => db.close()
    return db
  })
}

export async function withArchives<T>(
  mode: IDBTransactionMode,
  action: (accounts: IDBObjectStore, meta: IDBObjectStore, extras: IDBObjectStore) => Promise<T>,
) {
  const db = await openDatabase().catch(() => {
    throw new Error(tr('ui.storageOpenError'))
  })
  try {
    const tx = db.transaction(['accounts', 'exports', 'extras'], mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(new Error(tr('ui.storageSaveError')))
    })
    const [result] = await Promise.all([
      action(tx.objectStore('accounts'), tx.objectStore('exports'), tx.objectStore('extras')).catch(
        (error: unknown) => {
          if (mode === 'readwrite' && !tx.error) tx.abort()
          throw error
        },
      ),
      done,
    ])
    return result
  } finally {
    db.close()
  }
}

export async function setActiveArchive(key: string) {
  await withArchives('readwrite', (_, meta) => read(meta.put(key, 'active')))
}
