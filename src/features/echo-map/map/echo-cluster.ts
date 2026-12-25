import type Feature from 'ol/Feature.js'
import type { Extent } from 'ol/extent.js'
import type Projection from 'ol/proj/Projection.js'
import type VectorSource from 'ol/source/Vector.js'
import Cluster from 'ol/source/Cluster.js'
import type { EchoMapLocation } from '../domain/types.ts'
import { markerZoomScale } from './marker-zoom.ts'

const MAX_ECHO_CLUSTER_DISTANCE = 24
const DIAMOND_CONTACT_RATIO = 0.25
const CLUSTER_DIAMETER_RATIO = 0.75
export const EXPORT_MARKER_SCALE = 0.6

export class EchoCluster extends Cluster {
  private readonly isMoving: () => boolean
  private readonly interactionDistance: number
  private readonly exportMode: boolean

  constructor(source: VectorSource, isMoving: () => boolean, exportMode = false) {
    const distance = MAX_ECHO_CLUSTER_DISTANCE * (exportMode ? EXPORT_MARKER_SCALE : 1)
    // Keep the arithmetic mean of the member positions, independent of the seed.
    super({ source, distance, minDistance: 0 })
    this.isMoving = isMoving
    this.interactionDistance = distance
    this.exportMode = exportMode
  }

  protected override cluster(): void {
    if (!this.source || this.resolution === undefined) return
    const radius = this.distance * this.resolution
    const scale = this.exportMode ? EXPORT_MARKER_SCALE : markerZoomScale(this.resolution)
    const halfWidth = (scale * this.resolution) / 2
    const assigned = new Set<Feature>()
    const location = (feature: Feature) => feature.get('mapPoint').location as EchoMapLocation
    for (const seed of this.source.getFeatures()) {
      if (assigned.has(seed)) continue
      const { stateId, levelId, settlement } = location(seed)
      const [x, y] = this.geometryFunction(seed)!.getCoordinates()
      const extent = [x - radius, y - radius, x + radius, y + radius]
      // Keep the settlement portrait beside its own teleport, even at overview zoom.
      if (settlement || radius === 0) {
        this.features.push(this.createCluster([seed], extent))
        continue
      }
      const seedSize: number = seed.get('echoSize')
      let largestDiamond = seedSize
      // Filter before assigning neighbours so every floor gets its own cluster centres.
      const members = this.source.getFeaturesInExtent(extent).filter((feature) => {
        if (assigned.has(feature)) return false
        const point = location(feature)
        if (point.settlement || point.stateId !== stateId || point.levelId !== levelId) return false
        // Diamond edges touch at |dx| + |dy| = the sum of their half-widths.
        // Cluster when the remaining center distance is at most a quarter of that.
        const size: number = feature.get('echoSize')
        const threshold = Math.min(radius, (seedSize + size) * halfWidth * DIAMOND_CONTACT_RATIO)
        const { mapX, mapY } = point.coordinate
        if (Math.abs(x - mapX) + Math.abs(y - mapY) > threshold) return false
        largestDiamond = Math.max(largestDiamond, size)
        assigned.add(feature)
        return true
      })
      const cluster = this.createCluster(members, extent)
      if (members.length > 1)
        cluster.set('clusterDiameter', largestDiamond * CLUSTER_DIAMETER_RATIO, true)
      this.features.push(cluster)
    }
  }

  override loadFeatures(extent: Extent, resolution: number, projection: Projection): void {
    // Keep clusters for the whole source available while drawing a changing viewport.
    super.loadFeatures(
      extent,
      this.isMoving() ? (this.resolution ?? resolution) : resolution,
      projection,
    )
  }

  finishInteraction(
    extent: Extent,
    resolution: number,
    projection: Projection,
    separatePoints: boolean,
  ): void {
    const distance = separatePoints ? 0 : this.interactionDistance
    if (this.getDistance() !== distance) this.setDistance(distance)
    super.loadFeatures(extent, resolution, projection)
  }
}
