import { read, withArchives } from '#src/platform/browser/database.ts'
import { archiveKey } from '#src/core/accounts/identity.ts'
import { parseAccount, type AccountData } from '#src/core/accounts/achievements.ts'
import type { RawQuestArchive } from '#src/core/accounts/quests.ts'
import { host } from '#src/platform/bridge.ts'

let migration: Promise<void> | undefined
export async function nativeRecords(): Promise<Record<string, AccountData>> {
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

export const writeAchievement = (data: AccountData) => host.archiveWrite(JSON.stringify(data))
export const deleteAchievement = (key: string) => host.archiveDelete(key)
export const writeQuests = (data: RawQuestArchive) => host.questArchiveWrite(JSON.stringify(data))
export const deleteQuests = (key: string) => host.questArchiveDelete(key)

export async function nativeQuestFiles() {
  return Object.entries(JSON.parse(await host.questArchivesRead()) as Record<string, unknown>)
}
