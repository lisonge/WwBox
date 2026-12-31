import { isTauri, isMockHost } from '#src/lib/environment.ts'
import {
  archiveKey,
  defaultArchiveKey,
  read,
  readArchives,
  setActiveArchive,
  withArchives,
} from '#src/features/achievements/lib/archives.ts'
import { markQuest, parseQuestArchive, questIds, rawProgress, type QuestFile } from './progress.ts'
import { loadQuestCatalog } from './catalog.ts'
import type { LocalQuests } from '#src/platform/generated/bindings.ts'

const prefix = 'quests:'
const native = isTauri || isMockHost
const uidOf = (key: string) => (key === defaultArchiveKey ? null : key.slice(4))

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

async function nativeFiles() {
  const { host } = await import('#src/platform/bridge.ts')
  const files = JSON.parse(await host.questArchivesRead())
  return Object.entries(files)
}

export async function readQuestArchives(select?: string) {
  if (select !== undefined) await setActiveArchive(select)
  const [files, accounts, catalog] = await Promise.all([
    native ? nativeFiles() : localFiles(),
    readArchives(),
    loadQuestCatalog(),
  ])
  const snapshots = new Map(
    files.map(([key, value]) => [key, decode(key, value, catalog.index)] as const),
  )
  // A quest-only UID may have no achievement archive yet.
  const { selectedKey } = accounts
  const activeKey = selectedKey && snapshots.has(selectedKey) ? selectedKey : accounts.activeKey
  const keys = new Set([...accounts.archives.map((a) => a.key), ...snapshots.keys()])
  return {
    catalog,
    archives: [...keys].map((key) => ({
      key,
      uid: uidOf(key),
      capturedAt: snapshots.get(key)?.updatedAt,
    })),
    activeKey,
    raw: activeKey === accounts.activeKey ? accounts.raw : undefined,
    file: snapshots.get(activeKey),
  }
}

export async function deleteQuestArchive(key: string) {
  if (native) {
    const { host } = await import('#src/platform/bridge.ts')
    await host.questArchiveDelete(key)
    await setActiveArchive(defaultArchiveKey)
    return
  }
  await withArchives('readwrite', async (_, meta) => {
    meta.delete(prefix + key)
    meta.put(defaultArchiveKey, 'active')
  })
}

type QuestCapture = Extract<LocalQuests, { status: 'ready' }>
export type OlderCapture = {
  capture: QuestCapture
  existingAt: string
  existingCount: number
  incomingCount: number
}
type Edit =
  | { capture: QuestCapture; replace: boolean }
  | { id: number; complete: boolean }
  | { data: QuestFile; replace: boolean }
type EditResult = { file: QuestFile | null; older?: OlderCapture }

function applyEdit(
  key: string,
  previous: QuestFile | undefined,
  edit: Edit,
  catalog: Awaited<ReturnType<typeof loadQuestCatalog>>,
): EditResult {
  if ('capture' in edit) {
    const { uid, capturedAt, finishedQuestIds } = edit.capture
    const prior = previous && rawProgress(previous)
    // Match native recapture: keep manual completions, drop manual unchecks.
    const manual = prior?.manualOverrides ?? {}
    const file: QuestFile = {
      kind: 'quest-progress',
      schemaVersion: 2,
      uid,
      capturedAt,
      updatedAt: capturedAt,
      finishedQuestIds,
      manualOverrides: Object.fromEntries(Object.entries(manual).filter(([, done]) => done)),
    }
    if (
      !edit.replace &&
      prior?.capturedAt &&
      Date.parse(capturedAt) < Date.parse(prior.capturedAt)
    ) {
      return {
        file: null,
        older: {
          capture: edit.capture,
          existingAt: prior.capturedAt,
          existingCount: questIds(prior, catalog.quests).length,
          incomingCount: questIds(file, catalog.quests).length,
        },
      }
    }
    return { file }
  }
  if ('id' in edit) {
    const data: QuestFile = previous ?? {
      kind: 'quest-progress',
      schemaVersion: 1,
      uid: uidOf(key),
      ids: [],
    }
    return {
      file: markQuest(
        data,
        catalog.quests.find((q) => q.id === edit.id)!,
        edit.complete,
      ),
    }
  }
  if (
    !edit.replace &&
    previous &&
    (previous.schemaVersion === 1
      ? previous.ids.length
      : previous.finishedQuestIds.length || Object.keys(previous.manualOverrides).length)
  )
    return { file: null }
  return { file: { ...edit.data, updatedAt: edit.data.updatedAt ?? new Date().toISOString() } }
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
    const { host } = await import('#src/platform/bridge.ts')
    const next = update(new Map(await nativeFiles()).get(key))
    if (!next.file) return next
    const data = rawProgress(next.file)
    await host.questArchiveWrite(JSON.stringify(data))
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
