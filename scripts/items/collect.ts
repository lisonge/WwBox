import { readFile, writeFile } from 'node:fs/promises'
import { format, resolveConfig } from 'prettier'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { readResourceVersion } from '../achievements/version.ts'
import { gameRevision } from '../echo-map/lib/game-source.ts'
import { projectPath, readJson, writeJson } from '../echo-map/lib/files.ts'
import { readGameTable } from '../echo-map/lib/local-resources.ts'
import { readTexts } from '../game-text.ts'
import { publishItemIcons, readItemIcons } from './icons.ts'

// UI resources for the same 4.0.8 game data. The map has its own texture revision.
export const iconRevision = '3709d930843463d9de41f9f9a5ad15d3ce487b5c'
export const iconBaseUrl =
  'https://raw.githubusercontent.com/TomyJan/WutheringWaves-UIResources/' + iconRevision + '/'
const tables = [
  'item/iteminfo',
  'item/previewitem',
  'weapon/weaponconf',
  'weapon/weaponskin',
  'phantom/phantomitem',
  'calabash/calabashskin',
  'role/roleskin',
  'PlayerHead/playerheadre',
  'personal_card/backgroundcard',
  'Ornament/ornament',
  'Furniture/furniture',
  'MotorDIY/motorsticker',
  'MotorDIY/motorframe',
  'MotorDIY/motordecorations',
  'MotorDIY/motorskin',
  'PhantomBattle/phantombattlecard',
  'PhantomBattle/phantombattlebadge',
  'Rogue/roguecurrency',
  'PermanentRogue/roguerescurrency',
  'Roverlike/roverroguecurrency',
  'DiceGame/dicegamedice',
  'DiceGame/dicegamebadge',
  'DiceGame/dicegamecorebadge',
  'PhoneMsg/chatbg',
  'PhoneMsg/chattheme',
  'PhoneMsg/chatcharm',
  'HonamiStory/honamistoryitem',
]

type Row = {
  Id?: number
  ItemId?: number
  RoleSkinId?: number
  Name?: string
  Title?: string
  TitleName?: string
  MonsterName?: string
  WeaponName?: string
  Icon?: string
  RoleHeadIconLarge?: string
  ModelIconPath?: string
  DiceIconDetailed?: string
  BadgeIcon?: string
  CoreBadgeIcon?: string
  ActivityId?: number
  Obtainable?: boolean
  ObtainNpcId?: number
  CardFaceTexture?: string
  ChatCharmPathSmall?: string
  ChatThemePathSmall?: string
}

function iconPath(texture?: string) {
  if (!texture) return null
  const path = texture.split('.')[0].replace(/^\/Game\/Aki\/UI\//, '')
  if (!path.startsWith('UIResources/')) throw Error('Unknown item texture: ' + texture)
  return path + '.png'
}

export async function collectItems(publish = false) {
  const metadata = JSON.parse(await readFile('data/achievement-catalog.json', 'utf8'))
  const gameDataVersion: string = metadata.source.endsWith('/' + gameRevision)
    ? metadata.gameDataVersion
    : await readResourceVersion()
  const languages = Object.values(contentLanguageCodes)
  const rows = new Map<number, { table: string; key: string; icon: string | null }>()
  const keys = new Set<string>()
  const skins = new Map<number, Row>()
  const badges: Row[] = []
  for (const path of tables) {
    const table = path.split('/')[1]
    const source = await readGameTable<Row>('bin-' + table, 'BinData/' + path + '.json')
    for (const item of source) {
      const id = item.ItemId ?? item.Id
      if (!id || id < 0 || !Number.isSafeInteger(id) || rows.has(id))
        throw Error('Missing or duplicate item ID in ' + table + ': ' + id)
      if (table === 'roleskin') skins.set(id, item)
      if (table === 'dicegamecorebadge') badges.push(item)
      // Default player portraits inherit the character name and portrait from the role skin.
      const skin = item.RoleSkinId ? skins.get(item.RoleSkinId) : undefined
      const key =
        item.WeaponName ||
        item.MonsterName ||
        item.TitleName ||
        item.Name ||
        item.Title ||
        skin?.Name ||
        ''
      const icon = iconPath(
        item.Icon ||
          item.DiceIconDetailed ||
          item.CoreBadgeIcon ||
          item.BadgeIcon ||
          item.CardFaceTexture ||
          item.ModelIconPath ||
          item.RoleHeadIconLarge ||
          skin?.RoleHeadIconLarge ||
          item.ChatThemePathSmall ||
          item.ChatCharmPathSmall,
      )
      if (key) keys.add(key)
      if (table === 'iteminfo') keys.add('ItemInfo_' + id + '_Name')
      rows.set(id, { table, key, icon })
    }
  }
  const text = await readTexts(languages, keys)
  const items: Record<
    string,
    {
      table: string
      nameKey: string
      names: Record<string, string | null>
      icon: string | null
      iconUrl: string | null
    }
  > = {}
  for (const [id, { table, key, icon }] of rows) {
    const fallback = 'ItemInfo_' + id + '_Name'
    const nameKey =
      table === 'iteminfo' && !text(key)['zh-Hans'].title && text(fallback)['zh-Hans'].title
        ? fallback
        : key
    const localized = text(nameKey)
    const names = Object.fromEntries(languages.map((lang) => [lang, localized[lang].title]))
    if (!Object.values(names).some(Boolean) && !icon) continue
    items[id] = { table, nameKey, names, icon, iconUrl: null }
  }
  // Boss badges omit their artwork. Only share it with an unambiguous player badge.
  for (const badge of badges) {
    if (badge.Obtainable || badge.CoreBadgeIcon || !badge.ObtainNpcId) continue
    const item = items[badge.Id!]
    const matches = badges.filter(
      (other) =>
        other.Obtainable &&
        other.ActivityId === badge.ActivityId &&
        other.ObtainNpcId === badge.ObtainNpcId &&
        languages.every(
          (lang) => item.names[lang] && item.names[lang] === items[other.Id!].names[lang],
        ),
    )
    if (matches.length === 1) item.icon = items[matches[0].Id!].icon
  }
  if (publish) await publishItemIcons({ iconBaseUrl, items })
  const iconUrl = await readItemIcons()
  for (const item of Object.values(items)) item.iconUrl = iconUrl(item.icon)
  return {
    schemaVersion: 2,
    gameDataVersion,
    revision: gameRevision,
    iconBaseUrl,
    languages,
    count: Object.keys(items).length,
    items,
  }
}

export type ItemCatalog = Awaited<ReturnType<typeof collectItems>>

async function syncRoleAvatars(catalog: ItemCatalog) {
  const path = projectPath('src', 'data', 'roles.json')
  const data = await readJson<{ roles: Record<string, { id: number; avatarUrl: string }> }>(path)
  const roles = await readGameTable<{ Id: number; SkinId: number }>(
    'bin-roleinfo',
    'BinData/role/roleinfo.json',
  )
  const defaultSkins = new Map(roles.map((role) => [role.Id, role.SkinId]))
  for (const role of Object.values(data.roles)) {
    const skinId = defaultSkins.get(role.id)
    const skin = skinId && catalog.items[skinId]
    if (!skin || skin.table !== 'roleskin' || !skin.iconUrl)
      throw Error('Missing default avatar for role ' + role.id + '. Run pnpm item:images.')
    role.avatarUrl = skin.iconUrl
  }
  await writeJson(path, data, { skipUnchanged: true })
}

if (import.meta.main) {
  const filepath = 'data/item-catalog.json'
  const catalog = await collectItems(process.argv.includes('--publish-icons'))
  await syncRoleAvatars(catalog)
  await writeFile(
    filepath,
    await format(JSON.stringify(catalog), { ...(await resolveConfig(filepath)), filepath }),
  )
  console.log('Collected', catalog.count, 'items in', catalog.languages.length, 'languages.')
}
