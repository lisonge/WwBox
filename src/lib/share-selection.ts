import { rankSelection, unrankSelection } from '#src/features/achievements/share/combinadic.ts'
export const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export function uint(value: bigint) {
  let result = ''
  while (value >= 32n) {
    result += alphabet[32 + Number(value & 31n)]
    value >>= 5n
  }
  return result + alphabet[Number(value)]
}

export function encodeSelection(uid: string | null, completed: boolean[], dynamic = false) {
  const total = completed.filter(Boolean).length
  const reverse = total > completed.length / 2
  const flags = Number(reverse) | (dynamic ? 2 : 0)
  const k = reverse ? completed.length - total : total
  let { rank, width } = rankSelection(reverse ? completed.map((bit) => !bit) : completed, k)
  let body = ''
  for (let i = 0; i < width; i++) {
    body = alphabet[Number(rank & 63n)] + body
    rank >>= 6n
  }

  return uint(BigInt(uid ?? 0)) + alphabet[flags] + uint(BigInt(k)) + body
}

export function shareReader(payload: string) {
  let offset = 0
  function digit() {
    const value = alphabet.indexOf(payload[offset++])
    if (value < 0) throw new Error('Invalid share digit')
    return value
  }
  function readUint() {
    let value = 0n
    for (let shift = 0n; ; shift += 5n) {
      const part = digit()
      value |= BigInt(part & 31) << shift
      if (part < 32) {
        if (shift && !part) throw new Error('Non-canonical share integer')
        return value
      }
    }
  }

  function selection(resolve: (dynamic: boolean) => number[]) {
    const uid = readUint()
    const flags = digit()
    const reverse = !!(flags & 1)
    const ids = resolve(!!(flags & 2))
    const k = Number(readUint())
    const width = payload.length - offset
    if (flags > 3 || k * 2 + Number(reverse) > ids.length || width > Math.ceil(ids.length / 6))
      throw new Error('Invalid share header')
    let rank = 0n
    while (offset < payload.length) rank = (rank << 6n) | BigInt(digit())
    const bits = unrankSelection(ids.length, k, rank, width)
    const completed = new Set(ids.filter((_, i) => bits[i] !== reverse))

    return { uid: uid ? uid.toString() : null, ids, completed }
  }
  return { digit, readUint, selection }
}
