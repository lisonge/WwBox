import { FlatTable, openEditorData } from './echo-level-pak.ts'

export type XYZ = { x: number; y: number; z: number }
const metres = (cm: number) => Math.round(cm * 100) / 10000
function position(t: FlatTable): XYZ {
  return { x: metres(t.float(0)), y: metres(t.float(1)), z: metres(t.float(2)) }
}

function teleportData(component: FlatTable, transform: FlatTable, origin: XYZ) {
  const rotation = transform.table(1),
    scale = transform.table(2)
  const offset = component.table(2)
  const local = offset ? position(offset) : { x: 0, y: 0, z: 0 }
  // Unreal local transform in metres. Apply scale, roll, pitch, then yaw.
  const [roll, pitch, yaw] = [0, 1, 2].map((i) => ((rotation?.float(i) ?? 0) * Math.PI) / 180)
  const [x, y, z] = [local.x, local.y, local.z].map((n, i) => n * (scale?.float(i) || 1))
  const ry = Math.cos(roll) * y + Math.sin(roll) * z
  const rz = Math.cos(roll) * z - Math.sin(roll) * y
  const px = Math.cos(pitch) * x - Math.sin(pitch) * rz
  const pz = Math.sin(pitch) * x + Math.cos(pitch) * rz
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return {
    componentId: component.int(1),
    disabled: !!component.byte(0),
    local,
    arrival: {
      x: origin.x + c * px - s * ry,
      y: origin.y + s * px + c * ry,
      z: origin.z + pz,
    },
  }
}

export function readMapEntities(client: string, references: Set<string>) {
  const data = openEditorData(client)
  const entities = new Map<
    string,
    {
      stateId: number
      entityId: number
      areaId: number
      fixedNpc: boolean
      questIds: number[]
      hidden: boolean
      inverted: boolean
      patch: boolean
      blueprint: string
      coordinate: XYZ
      teleport?: ReturnType<typeof teleportData>
    }
  >()
  try {
    for (const key of references) {
      const path = 'Levels/' + key + '.bytes'
      if (!data.has(path)) continue
      const [stateId, entityId] = key.split('/').map(Number)
      const entity = new FlatTable(data.get(path))
      const ownerPath = 'EntityOwners/' + key + '.bytes'
      const owners = data.has(ownerPath) ? new FlatTable(data.get(ownerPath)).tables(3) : []
      const components = entity.table(6)?.tables(0) ?? []
      const component = components.find((t) => t.string(0) === 'TeleportComponent')?.table(2)
      const transform = entity.table(15),
        pos = transform?.table(0)
      if (!pos || !transform) continue
      const coordinate = position(pos)
      entities.set(key, {
        stateId,
        entityId,
        coordinate,
        areaId: entity.int(17),
        fixedNpc: !owners.length && components.some((t) => t.string(0) === 'NpcPerformComponent'),
        questIds: owners.filter((o) => o.byte(0) === 0).map((o) => o.int(1)),
        hidden: !!entity.byte(9),
        inverted: Math.abs(transform.table(1)?.float(0) ?? 0) > 90,
        patch: data.patched(path),
        blueprint: entity.string(5),
        teleport: component ? teleportData(component, transform, coordinate) : undefined,
      })
    }
  } finally {
    data.close()
  }
  return { entities, packages: data.packages }
}
