import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

// pakchunk43 v12 contains the editor's plain FlatBuffers. Only read uncompressed,
// unencrypted entries. In particular, never scan unrelated packages for a match.
class Cursor {
  readonly bytes: Buffer
  at: number
  constructor(bytes: Buffer, at = 0) {
    this.bytes = bytes
    this.at = at
  }
  int() {
    const n = this.bytes.readInt32LE(this.at)
    this.at += 4
    return n
  }
  long() {
    const n = Number(this.bytes.readBigInt64LE(this.at))
    this.at += 8
    return n
  }
  string() {
    const length = this.int()
    const start = this.at
    this.at += Math.abs(length) * (length < 0 ? 2 : 1)
    return this.bytes.toString(length < 0 ? 'utf16le' : 'utf8', start, this.at).replace(/\0$/, '')
  }
}

function mountedFiles(client: string) {
  const files = [join(client, 'Content/Paks/pakchunk43-WindowsNoEditor.pak')]
  const resources = join(client, 'Saved/Resources')
  const versions = readdirSync(resources)
    .filter((s) => /^\d+\.\d+\.\d+$/.test(s))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const current = versions.at(-1)
  if (current) {
    const base = join(resources, current)
    const lines = readFileSync(join(base, 'Mount/MountResource.txt'), 'utf8')
      .split('::Del::')[0]
      .split(/\r?\n/)
    for (const line of lines) {
      const path = line.split(',')[0]
      if (/^Resource\/[\d.]+\/pakchunk43-WindowsNoEditor_P$/.test(path))
        files.push(join(base, path + '.pak'))
    }
  }
  return files
}

type Entry = { fd: number; offset: number; size: number; patch: boolean }
function read(fd: number, offset: number, size: number) {
  const data = Buffer.allocUnsafe(size)
  if (readSync(fd, data, 0, size, offset) !== size) throw Error('Short PAK read')
  return data
}
function indexPak(fd: number, patch: boolean, entries: Map<string, Entry>) {
  const footer = read(fd, fstatSync(fd).size - 512, 512)
  const magic = footer.lastIndexOf(Buffer.from('e1126f5a', 'hex'))
  if (magic < 17 || footer[magic - 1] !== 0 || footer.readInt32LE(magic + 4) !== 12)
    throw Error('Expected a plain v12 editor package')
  const header = new Cursor(footer, magic + 8)
  const index = new Cursor(read(fd, header.long(), header.long()))
  if (!index.string().endsWith('/Aki/Config/UniverseEditorConfig/'))
    throw Error('Unexpected package mount')
  const count = index.int()
  index.long()
  if (index.int()) index.at += 36
  if (!index.int()) throw Error('Missing directory index')
  const dirs = new Cursor(read(fd, index.long(), index.long()))
  index.at += 20
  const length = index.int()
  const encoded = index.bytes.subarray(index.at, index.at + length)
  let deleted = 0,
    updated = 0,
    added = 0
  const dirCount = dirs.int()
  for (let di = 0; di < dirCount; di++) {
    const dir = dirs.string().replace(/\/$/, '')
    const needed =
      /^(Levels|EntityOwners)\/\d+$/.test(dir) ||
      dir === 'LevelPlays' ||
      dir === 'Quests' ||
      dir === 'Prefabs'
    const n = dirs.int()
    for (let i = 0; i < n; i++) {
      const file = dirs.string(),
        position = dirs.int()
      if (!needed) continue
      const key = dir + '/' + file
      if (position === -2147483648) {
        entries.delete(key)
        if (dir.startsWith('Levels/')) deleted++
        continue
      }
      const cursor = new Cursor(encoded, position)
      const flags = cursor.int(),
        custom = encoded[cursor.at++]
      if (custom !== 0 || ((flags >>> 22) & 127) !== 0)
        throw Error('Unsupported editor entry: ' + key)
      if (((flags >>> 16) & 63) === 63) cursor.at += 4
      const size = flags & 0x20000000 ? cursor.int() : cursor.long()
      const offset = flags & 0x80000000 ? cursor.int() : cursor.long()
      if (dir.startsWith('Levels/')) {
        if (entries.has(key)) updated++
        else added++
      }
      entries.set(key, { fd, offset: offset + 53, size, patch })
    }
  }
  return { count, added, updated, deleted }
}

export function openEditorData(client: string) {
  const entries = new Map<string, Entry>(),
    handles: number[] = []
  const close = () => handles.forEach((fd) => closeSync(fd))
  try {
    const packages = mountedFiles(client).map((file, i) => {
      const fd = openSync(file, 'r')
      handles.push(fd)
      return { file: relative(client, file), ...indexPak(fd, i > 0, entries) }
    })
    return {
      packages,
      close,
      paths: entries.keys(),
      has: (key: string) => entries.has(key),
      patched: (key: string) => entries.get(key)?.patch === true,
      get(key: string) {
        const e = entries.get(key)
        if (!e) throw Error('Unknown editor file: ' + key)
        return read(e.fd, e.offset, e.size)
      },
    }
  } catch (error) {
    close()
    throw error
  }
}

// FlatBuffers offsets are relative to the field. An omitted scalar has its
// default value and an omitted reference must not point back at the root.
export class FlatTable {
  readonly data: Buffer
  readonly start: number
  private readonly vtable: number
  constructor(data: Buffer, start = data.readUInt32LE(0)) {
    this.data = data
    this.start = start
    this.vtable = start - data.readInt32LE(start)
  }
  private field(field: number) {
    const n = 4 + field * 2
    if (n >= this.data.readUInt16LE(this.vtable)) return 0
    const delta = this.data.readUInt16LE(this.vtable + n)
    return delta ? this.start + delta : 0
  }
  private address(field: number) {
    const p = this.field(field)
    return p ? p + this.data.readUInt32LE(p) : 0
  }
  int(field: number) {
    const p = this.field(field)
    return p ? this.data.readInt32LE(p) : 0
  }
  byte(field: number) {
    const p = this.field(field)
    return p ? this.data[p] : 0
  }
  float(field: number) {
    const p = this.field(field)
    return p ? this.data.readFloatLE(p) : 0
  }
  string(field: number) {
    const p = this.address(field)
    return p ? this.data.toString('utf8', p + 4, p + 4 + this.data.readUInt32LE(p)) : ''
  }
  ints(field: number) {
    const p = this.address(field)
    if (!p) return []
    return Array.from({ length: this.data.readUInt32LE(p) }, (_, i) =>
      this.data.readInt32LE(p + 4 + i * 4),
    )
  }
  table(field: number) {
    const p = this.address(field)
    return p ? new FlatTable(this.data, p) : undefined
  }
  tables(field: number) {
    const p = this.address(field)
    if (!p) return []
    return Array.from({ length: this.data.readUInt32LE(p) }, (_, i) => {
      const offset = p + 4 + i * 4
      return new FlatTable(this.data, offset + this.data.readUInt32LE(offset))
    })
  }
}

// Follow child nodes and decorators. General references also include unrelated
// anchors, sometimes from a different encounter.
export function behaviourNodes(node: FlatTable): FlatTable[] {
  const children = node.tables(40)
  if (node.byte(0) === 4) children.push(node.table(7)!)
  return [node, ...children.flatMap(behaviourNodes)]
}
