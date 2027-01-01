export function sharePath(
  path: '/achievement' | '/map' | '/quest',
  version: number,
  payload: string,
) {
  return `${path}/s/${version}.${payload}`
}

export function parseShareToken(token: string) {
  const match = /^([1-9]\d*)\.([A-Za-z0-9_-]+)$/.exec(token)
  return match ? { version: match[1], payload: match[2] } : null
}
