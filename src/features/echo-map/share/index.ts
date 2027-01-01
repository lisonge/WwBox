import { parseShareToken, sharePath } from '#src/core/share/link.ts'
import { sessionSchema, type Session } from '../domain/session.ts'
import type { MapBase } from '../domain/types.ts'
import { decodeV1, encodeV1 } from './v1.ts'

export function mapSharePath(session: Session, route: boolean) {
  return sharePath('/map', 1, encodeV1(session, route))
}

export function readShare(token: string, data: MapBase) {
  const share = parseShareToken(token)
  if (!share) return { error: 'echoMap.shareInvalid' } as const
  if (share.version !== '1') return { error: 'echoMap.shareUnsupported' } as const
  try {
    const { payload } = share
    const { session, route } = decodeV1(payload)
    // Validate the shared map, floor and filters against the current dataset.
    const saved = sessionSchema(data).parse(session)
    if (encodeV1(saved, route) !== payload) {
      return { error: 'echoMap.shareInvalid' } as const
    }
    return { saved, route }
  } catch {
    return { error: 'echoMap.shareInvalid' } as const
  }
}
