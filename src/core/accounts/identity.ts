export const defaultArchiveKey = 'default'

export function archiveKey(uid: string | null) {
  return uid ? `uid:${uid}` : defaultArchiveKey
}

export function uidOf(key: string) {
  return key === defaultArchiveKey ? null : key.slice(4)
}
