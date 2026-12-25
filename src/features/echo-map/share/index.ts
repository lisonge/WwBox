import { parseSession, serializeSession, type Session } from '../domain/session.ts'
import type { MapDataset } from '../domain/types.ts'
import { decodeV1, encodeV1 } from './v1.ts'

export const webMapUrl = 'https://ww.songe.li/map'

export function sharePath(session: Session, route: boolean) {
  return '/map/1/' + encodeV1(session, route)
}

export function readShare(version: string, payload: string, data: MapDataset) {
  if (version !== '1') return { error: 'echoMap.shareUnsupported' } as const
  try {
    const { session, route } = decodeV1(payload)
    // Apply the same map, floor and filter validation as legacy links.
    const saved = parseSession(serializeSession(session), data)
    if (encodeV1(saved, route) !== payload) {
      return { error: 'echoMap.shareInvalid' } as const
    }
    return { saved, route }
  } catch {
    return { error: 'echoMap.shareInvalid' } as const
  }
}
