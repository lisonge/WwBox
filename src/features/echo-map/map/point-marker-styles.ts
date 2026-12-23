import CircleStyle from 'ol/style/Circle.js'
import Fill from 'ol/style/Fill.js'
import Icon from 'ol/style/Icon.js'
import ImageState from 'ol/ImageState.js'
import { shared as iconImageCache } from 'ol/style/IconImageCache.js'
import Stroke from 'ol/style/Stroke.js'
import Style from 'ol/style/Style.js'
import Text from 'ol/style/Text.js'
import type { EchoDefinition, EchoMapLocation, NavigationPoint } from '../domain/types.ts'
import { PORTRAIT_MARKER_SIZES } from './portrait-marker.ts'
import { createEchoMarkerStyles } from './echo-marker.ts'

export const NON_TELEPORT_OPACITY = 0.75
export const NON_TELEPORT_BRIGHTNESS = 0.45

export function createPointMarkerStyles(
  onChange: (category: 'echo' | 'navigation') => void,
  options: {
    exportMode?: boolean
    pixelRatio?: number
  } = {},
) {
  const navigationStyleCache = new Map<string, Style[]>()
  const pendingGrayscaleIcons = new Map<Icon, () => void>()
  const echoGroupStyles = createEchoMarkerStyles(() => onChange('echo'), options.pixelRatio)
  let echoDefinitions: readonly EchoDefinition[] = []
  let selectedEchoIds: ReadonlySet<string> | undefined

  function updateEchoes(
    echoes: readonly EchoDefinition[],
    activeEchoIds?: ReadonlySet<string>,
  ): void {
    echoDefinitions = echoes
    selectedEchoIds = activeEchoIds
  }

  function visibleMembers(location: EchoMapLocation) {
    return location.members.filter(({ echoId }) => !selectedEchoIds || selectedEchoIds.has(echoId))
  }

  function echo(location: EchoMapLocation): Style[] | undefined {
    return echoGroupStyles.get(visibleMembers(location), echoDefinitions, {
      besideEntrance: !!location.markId && !options.exportMode,
    }).styles
  }
  function echoCluster(locations: readonly EchoMapLocation[], clusterDiameter: number): Style[] {
    return echoGroupStyles.get(locations.flatMap(visibleMembers), echoDefinitions, {
      clusterDiameter,
    }).styles
  }

  function navigation(location: NavigationPoint): Style[] {
    const isFastTravel = location.mode === 'fast-travel'
    const key = `${location.typeId}:${location.kind}:${location.mode}:${location.iconUrl || location.typeName}`
    const cached = navigationStyleCache.get(key)
    if (cached) return cached
    const iconUrl = location.iconUrl ?? ''
    if (
      options.exportMode &&
      iconUrl &&
      iconImageCache.get(iconUrl, null)?.getImageState() === ImageState.ERROR
    ) {
      iconImageCache.set(iconUrl, null, null)
    }
    const styles = [
      new Style({
        text: !location.iconUrl
          ? new Text({
              text: location.typeName,
              offsetY: 18,
              font: '11px sans-serif',
              fill: new Fill({
                color: isFastTravel ? '#cde8dc' : `rgba(74, 74, 74, ${NON_TELEPORT_OPACITY})`,
              }),
              stroke: new Stroke({ color: '#07120e', width: 3 }),
            })
          : undefined,
        image: location.iconUrl
          ? new Icon({
              src: iconUrl,
              crossOrigin: 'anonymous',
              // Game map icons already contain their frames and fit a 128px atlas cell.
              scale: location.kind === 'boss' ? PORTRAIT_MARKER_SIZES[4] / 128 : 0.28,
              opacity: isFastTravel ? 1 : NON_TELEPORT_OPACITY,
            })
          : new CircleStyle({
              radius: 6,
              fill: new Fill({
                color: isFastTravel ? '#65f1c2' : `rgba(74, 74, 74, ${NON_TELEPORT_OPACITY})`,
              }),
            }),
      }),
    ]
    navigationStyleCache.set(key, styles)
    if (!isFastTravel) {
      for (const style of styles) applyGrayscale(style)
    }
    return styles
  }

  function applyGrayscale(style: Style): void {
    const icon = style.getImage()
    if (!(icon instanceof Icon)) return
    const scale = icon.getScale()
    const update = () => {
      const state = icon.getImageState()
      if (state !== ImageState.LOADED && state !== ImageState.ERROR) return
      icon.unlistenImageChange(update)
      pendingGrayscaleIcons.delete(icon)
      if (state === ImageState.ERROR) return
      const size = icon.getSize()
      const width = size?.[0]
      const height = size?.[1]
      if (!width || !height) return
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) return
      // Reducing brightness adds a black overlay without filling transparent pixels.
      context.filter = `grayscale(1) brightness(${NON_TELEPORT_BRIGHTNESS})`
      const origin = icon.getOrigin() ?? [0, 0]
      context.drawImage(
        icon.getImage(1),
        origin[0] ?? 0,
        origin[1] ?? 0,
        width,
        height,
        0,
        0,
        width,
        height,
      )
      style.setImage(new Icon({ img: canvas, scale, opacity: NON_TELEPORT_OPACITY }))
      onChange('navigation')
    }
    pendingGrayscaleIcons.set(icon, update)
    icon.listenImageChange(update)
    icon.load()
    update()
  }

  function dispose(): void {
    for (const [icon, update] of pendingGrayscaleIcons) icon.unlistenImageChange(update)
    pendingGrayscaleIcons.clear()
    echoGroupStyles.dispose()
    navigationStyleCache.clear()
  }

  return {
    updateEchoes,
    echoSize: (location: EchoMapLocation) =>
      echoGroupStyles.size(visibleMembers(location), echoDefinitions),
    echo,
    echoCluster,
    navigation,
    dispose,
    ready: async () => {
      await Promise.all([
        echoGroupStyles.ready(),
        ...[...navigationStyleCache.values()].flatMap((styles) =>
          styles.flatMap((style) => {
            const image = style.getImage()?.getImage(1)
            return image instanceof HTMLImageElement ? [image.decode()] : []
          }),
        ),
      ])
    },
  }
}
