import { initialSession, type Session } from '../domain/session.ts'

// V1 assigns each Echo a permanent bit position, independent of display order.
const echoIds = [
  6000038, 6000040, 6000041, 6000046, 6000047, 6000049, 6000050, 6000051, 6000054, 6000055, 6000056,
  6000057, 6000058, 6000061, 6000062, 6000063, 6000064, 6000065, 6000066, 6000067, 6000068, 6000069,
  6000070, 6000071, 6000072, 6000073, 6000074, 6000075, 6000076, 6000077, 6000078, 6000079, 6000080,
  6000081, 6000093, 6000094, 6000095, 6000096, 6000097, 6000098, 6000099, 6000100, 6000101, 6000102,
  6000103, 6000104, 6000107, 6000108, 6000109, 6000110, 6000111, 6000112, 6000117, 6000118, 6000119,
  6000120, 6000161, 6000162, 6000163, 6000164, 6000165, 6000166, 6000168, 6000169, 6000170, 6000171,
  6000172, 6000173, 6000174, 6000175, 6000176, 6000177, 6000178, 6000179, 6000180, 6000181, 6000182,
  6000183, 6000184, 6000185, 6000186, 6000187, 6000188, 6000193, 6000194, 6000195, 6000196, 6000197,
  6000198, 6000202, 6000203, 6000204, 6000205, 6000206, 6000207, 6000208, 6000209, 6000210, 6000211,
  6000212, 6000213, 6000214, 6000215, 6000216, 6000219, 6000220, 6000222, 6000223, 6000224, 6000226,
  6000227, 6000228, 6000229, 6000230, 6000231, 6000232, 6000233, 6000234, 6000235, 6000236, 6000237,
  6000238, 6000239, 6000240, 6000241, 6000242, 6000246, 6000252, 390070051, 390070052, 390070053,
  390070064, 390070065, 390070066, 390070067, 390070068, 390070069, 390070070, 390070071, 390070074,
  390070075, 390070076, 390070077, 390070078, 390070079, 390070100, 390070105, 390077004, 390077005,
  390077012, 390077013, 390077016, 390077017, 390077021, 390077022, 390077023, 390077024, 390077025,
  390077028, 390077029, 390077033, 390077038, 391070076,
].map(String)
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const precision = 100000

// Each integer uses five data bits per character. Bit 5 indicates another digit.
function uint(value: number): string {
  let result = ''
  while (value >= 32) {
    result += alphabet[32 + (value % 32)]
    value = Math.floor(value / 32)
  }
  return result + alphabet[value]
}

function signed(value: number) {
  return uint(value < 0 ? -2 * value - 1 : 2 * value)
}

function deltas(values: number[]) {
  return values.map((v, i) => uint(i ? v - values[i - 1] - 1 : v)).join('')
}

function bitmap(values: number[]) {
  const digits = Array<number>(Math.ceil((values.at(-1)! + 1) / 6)).fill(0)
  for (const n of values) digits[Math.floor(n / 6)] |= 1 << (n % 6)
  return digits.map((n) => alphabet[n]).join('')
}

const flags = {
  route: 1,
  bitmap: 2,
  view: 4,
  sets: 8,
  map: 16,
  floor: 32,
  reverse: 64,
  walking: 128,
  hideOtherFloors: 256,
  cost1: 512,
  cost3: 1024,
}

export function encodeV1(s: Session, route: boolean): string {
  const echoes = s.echoes.map((id) => echoIds.indexOf(id)).sort((a, b) => a - b)
  if (echoes[0] === -1) throw new Error('Missing V1 Echo ID')
  const list = deltas(echoes)
  const bits = echoes.length ? bitmap(echoes) : ''
  const sets = s.sonatas.map(Number).sort((a, b) => a - b)
  let header = route ? flags.route : 0
  if (bits.length < list.length) header |= flags.bitmap
  if (s.gravity === 2) header |= flags.reverse
  if (!s.hideLocal) header |= flags.walking
  if (s.hideOtherFloorEchoes) header |= flags.hideOtherFloors
  if (s.costs.includes(1)) header |= flags.cost1
  if (s.costs.includes(3)) header |= flags.cost3
  let body = ''
  if (s.stateId !== initialSession.stateId) {
    header |= flags.map
    body += uint(s.stateId)
  }
  if (s.levelId) {
    header |= flags.floor
    const [level, layer] = s.levelId.split('/').map(Number)
    body += signed(level) + uint(layer)
  }
  if (s.viewport) {
    header |= flags.view
    for (const value of [...s.viewport.center, s.viewport.zoom]) {
      body += signed(Math.round(value * precision))
    }
  }
  if (sets.length) {
    header |= flags.sets
    body += uint(sets.length) + deltas(sets)
  }
  return (
    alphabet[header & 63] + alphabet[header >> 6] + body + (header & flags.bitmap ? bits : list)
  )
}

export function decodeV1(text: string) {
  let offset = 0
  function digit() {
    const n = alphabet.indexOf(text[offset++])
    if (n < 0) throw new Error('Invalid V1 digit')
    return n
  }
  function read() {
    let n = 0
    for (let factor = 1; factor <= 2 ** 30; factor *= 32) {
      const value = digit()
      n += (value & 31) * factor
      if (value < 32) return n
    }
    throw new Error('Invalid V1 integer')
  }
  function readSigned() {
    const n = read()
    return n % 2 ? -(n + 1) / 2 : n / 2
  }

  const header = digit() | (digit() << 6)
  if (header >= 2048) throw new Error('Invalid V1 flags')
  const session: Session = {
    ...initialSession,
    stateId: header & flags.map ? read() : initialSession.stateId,
    levelId: header & flags.floor ? readSigned() + '/' + read() : null,
    gravity: header & flags.reverse ? 2 : 1,
    hideLocal: !(header & flags.walking),
    hideOtherFloorEchoes: !!(header & flags.hideOtherFloors),
    costs: [],
    echoes: [],
    sonatas: [],
  }
  if (header & flags.cost1) session.costs.push(1)
  if (header & flags.cost3) session.costs.push(3)
  if (header & flags.view) {
    session.viewport = {
      center: [readSigned() / precision, readSigned() / precision],
      zoom: readSigned() / precision,
    }
  }
  if (header & flags.sets) {
    let id = -1
    const count = read()
    for (let i = 0; i < count; i++) {
      id += read() + 1
      session.sonatas.push(String(id))
    }
  }
  function addEcho(index: number) {
    if (!echoIds[index]) throw new Error('Unknown V1 Echo ID')
    session.echoes.push(echoIds[index])
  }
  if (header & flags.bitmap) {
    for (let base = 0; offset < text.length; base += 6) {
      const bits = digit()
      for (let i = 0; i < 6; i++) if (bits & (1 << i)) addEcho(base + i)
    }
  } else {
    let index = -1
    while (offset < text.length) {
      index += read() + 1
      addEcho(index)
    }
  }
  const route = !!(header & flags.route)
  if (route && !session.echoes.length) throw new Error('Missing V1 route targets')
  return { session, route }
}
