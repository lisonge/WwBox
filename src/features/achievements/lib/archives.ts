import { isTauri } from '#src/lib/environment.ts'
import { archiveKey } from '#src/core/accounts/identity.ts'
import { parseAccount } from '#src/core/accounts/achievements.ts'
import { read, withArchives, setActiveArchive } from '#src/platform/browser/database.ts'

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
