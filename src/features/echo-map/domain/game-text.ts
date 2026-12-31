import catalog from '#root/data/echo-map/source/game-text.json' with { type: 'json' }
import bindings from '#root/data/echo-map/source/map-text-ids.json' with { type: 'json' }
import { translations, type AppLanguage } from '#src/i18n/resources.ts'
import { imageUrl } from '#src/lib/image-cdn.ts'
import type { MapDataset, LayeredMapDefinition } from './types.ts'
const texts: Record<string, string[]> = catalog.texts
const index: Record<string, string> = bindings.index
const order: Record<string, number> = bindings.order
function gameText(id: string, language: AppLanguage) {
  return texts[id][catalog.languages.indexOf(language)]
}
export function shortFloorName(group: string, name: string): string {
  const parent = group.trim()
  const original = name.trim()
  if (!parent || original === parent) return original

  let label = original
  if (label.startsWith(parent)) {
    label = label.slice(parent.length).replace(/^[\s·・:：–—-]+/u, '')
  }
  if (label.endsWith(parent)) {
    label = label.slice(0, -parent.length).replace(/[\s·・:：–—-]+$/u, '')
  }
  return label || original
}

export function floorTooltipLabel(group: string, name: string) {
  const parent = group.trim()
  const label = shortFloorName(parent, name)
  return parent && parent !== label ? parent + ' · ' + label : label
}

// Presentation only. Collapse text repeated across the already bound floors.
function floorGroupName(names: string[], language: AppLanguage) {
  const title = names[0].split(/\s*(?:[·・:：]|\s-\s)\s*/u)[0]
  if (title !== names[0] && names.every((name) => name.startsWith(title))) return title
  const segmenter = new Intl.Segmenter(language, { granularity: 'word' })
  const parts = Array.from(segmenter.segment(names[0]), (s) => s.segment)
  let prefix = '',
    suffix = ''
  for (const part of parts) {
    if (!names.every((name) => name.startsWith(prefix + part))) break
    prefix += part
  }
  for (const part of parts.reverse()) {
    if (!names.every((name) => name.endsWith(part + suffix))) break
    suffix = part + suffix
  }
  return (prefix.length >= suffix.length ? prefix : suffix).replace(
    /^[\s·・:：–—-]+|[\s·・:：–—-]+$/gu,
    '',
  )
}

export function localizeTiles(
  source: Pick<MapDataset, 'source' | 'language'>,
  language: AppLanguage,
) {
  const changeCdn = ((source.language ?? 'zh-CN') === 'zh-CN') !== (language === 'zh-CN')
  return changeCdn
    ? {
        ...source.source,
        tileUrls: Object.fromEntries(
          Object.entries(source.source.tileUrls).map(([key, url]) => [
            key,
            imageUrl(url, language, 'tiles'),
          ]),
        ),
      }
    : source.source
}

export function localizeMap(source: MapDataset, language: AppLanguage): MapDataset {
  if (source.language === language) return source
  function translate<T extends { id: string | number; name: string }>(kind: string, row: T) {
    const key =
      'textId' in row && typeof row.textId === 'string' ? row.textId : index[kind + ':' + row.id]
    return { ...row, name: key ? gameText(key, language) : row.name }
  }
  function localizeLayer(layer: LayeredMapDefinition) {
    const group = translate('layer', layer)
    const floors = layer.floors
      .map((floor) => translate('floor', floor))
      .sort((a, b) => order[a.id] - order[b.id])
    const names = floors.map((f) => f.name)
    if (floors.length === 2 && index['floor:' + floors[0].id] === index['floor:' + floors[1].id]) {
      // The official tiles split a single game location into upper and lower overlays.
      const { upperFloor, lowerFloor } = translations[language].echoMap
      floors[0].name += ' · ' + upperFloor
      floors[1].name += ' · ' + lowerFloor
    } else if (names.length > 1 && index['layer:' + layer.id] === index['floor:' + floors[0].id]) {
      group.name = floorGroupName(names, language) || group.name
    }
    return { ...group, floors }
  }
  const echoes = source.echoes.map((row) => ({
    ...translate('echo', row),
    iconUrl: imageUrl(row.iconUrl, language, 'icons'),
  }))
  const names = new Map(echoes.map((e) => [e.id, e.name]))
  const navigationPoints = source.navigationPoints.map((p) => ({
    ...p,
    iconUrl: imageUrl(p.iconUrl, language, 'png-icons'),
    typeName: gameText(p.textId, language),
  }))
  const marks = new Map(navigationPoints.map((p) => [p.id, p.typeName]))
  return {
    ...source,
    source: localizeTiles(source, language),
    echoLocations: source.echoLocations.map((p) => ({
      ...p,
      typeName: p.markId
        ? marks.get(p.markId)!
        : p.members.map((m) => names.get(m.echoId) + ' ×' + m.count).join(' · '),
    })),
    navigationPoints,
    connectors: source.connectors.map((c) => ({ ...c, name: marks.get(c.id)! })),
    language,
    echoes,
    sonatas: source.sonatas.map((row) => ({
      ...translate('sonata', row),
      iconUrl: imageUrl(row.iconUrl, language, 'png-icons'),
    })),
    regionLabels: source.regionLabels.map((row) => translate('region', row)),
    mapNavigation: source.mapNavigation.map((row) => ({
      ...translate('country', row),
      groups: row.groups.map((group) => translate('group', group)),
    })),
    states: source.states.map((state) => ({
      ...translate('state', state),
      layeredMaps: state.layeredMaps.map(localizeLayer),
    })),
  }
}
