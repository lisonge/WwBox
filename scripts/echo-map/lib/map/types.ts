export interface MapConfiguration {
  resourceHash: string
  states: { id: number; name: string }[]
  tileIdsByState: Record<string, string[]>
}

export interface MapStatePayload {
  state: { id: number; name: string }
  layerData: unknown
  gravityData: unknown
}
