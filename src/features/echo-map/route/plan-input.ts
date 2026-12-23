import type {
  EchoMapLocation,
  MapDataset,
  NavigationPoint,
  PointLocationBase,
  RoutePoint,
} from '../domain/types.ts'
import { gameToMapCoordinate } from '../domain/projection.ts'
export type RoutePlanInput = ReturnType<typeof createRoutePlanInput>

export function createRoutePlanInput(
  dataset: MapDataset | null,
  locations: readonly EchoMapLocation[],
  startPoints: readonly NavigationPoint[],
  activeEchoIds?: ReadonlySet<string>,
) {
  const names = new Map(dataset?.echoes.map(({ id, name }) => [id, name]))
  function toRoutePoint(location: PointLocationBase, echoId: string | null): RoutePoint {
    return {
      id: location.id,
      name: echoId === null ? location.typeName : (names.get(echoId) ?? location.typeName),
      echoId,
      stateId: location.stateId,
      levelId: location.levelId,
      coordinate: location.gameCoordinate,
      mapCoordinate: [location.coordinate.mapX, location.coordinate.mapY],
    }
  }
  function toStartRoutePoint(location: NavigationPoint): RoutePoint {
    const coordinate = location.teleportCoordinate ?? location.gameCoordinate
    const isTeleportArrival = location.teleportCoordinate !== undefined
    return {
      id: location.id,
      name: location.typeName,
      echoId: null,
      stateId: location.stateId,
      levelId: location.levelId,
      coordinate,
      mapCoordinate: isTeleportArrival
        ? gameToMapCoordinate(coordinate.x, coordinate.y)
        : [location.coordinate.mapX, location.coordinate.mapY],
      ...(isTeleportArrival ? { isTeleportArrival: true as const } : {}),
    }
  }
  return {
    points: locations.flatMap((location) => {
      const members = location.members
        .filter(({ echoId }) => !activeEchoIds || activeEchoIds.has(echoId))
        .map((member) => ({ ...member, name: names.get(member.echoId) ?? member.echoId }))
      if (members.length === 0) return []
      return [
        {
          ...toRoutePoint(location, null),
          name: location.markId
            ? location.typeName
            : members.map(({ name, count }) => `${name} ×${count}`).join(' · '),
          members,
        },
      ]
    }),
    startPoints: startPoints.map(toStartRoutePoint),
    connectors: (dataset?.connectors ?? []).filter((c) => c.stateId === locations[0]?.stateId),
  }
}
