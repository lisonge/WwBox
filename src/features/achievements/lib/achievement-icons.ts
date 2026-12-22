import imageLinks from '#src/data/image-links.json' with { type: 'json' }

const categoryIcon1 = imageLinks['achievement-category-1.png']
const categoryIcon2 = imageLinks['achievement-category-2.png']
const categoryIcon3 = imageLinks['achievement-category-3.png']
const categoryIcon4 = imageLinks['achievement-category-4.png']
const achievementTabIcon = imageLinks['achievement-tab.png']
const groupIcon005 = imageLinks['achievement-group-005.png']
const groupIcon004 = imageLinks['achievement-group-004.png']
const groupIcon016 = imageLinks['achievement-group-016.png']
const groupIcon017 = imageLinks['achievement-group-017.png']
const groupIcon020 = imageLinks['achievement-group-020.png']
const groupIcon022 = imageLinks['achievement-group-022.png']
const groupIcon023 = imageLinks['achievement-group-023.webp']
const groupIcon007 = imageLinks['achievement-group-007.png']
const groupIcon012 = imageLinks['achievement-group-012.png']
const groupIcon010 = imageLinks['achievement-group-010.png']
const groupIcon014 = imageLinks['achievement-group-014.png']
const groupIcon015 = imageLinks['achievement-group-015.png']
const groupIcon011 = imageLinks['achievement-group-011.png']
const groupIcon006 = imageLinks['achievement-group-006.png']
const groupIcon019 = imageLinks['achievement-group-019.png']
const groupIcon002 = imageLinks['achievement-group-002.png']
const groupIcon009 = imageLinks['achievement-group-009.png']
const groupIcon021 = imageLinks['achievement-group-021.png']
const groupIcon013 = imageLinks['achievement-group-013.png']

// IDs and shared sprites follow the game's achievementcategory and achievementgroup tables.
// Original PNG sprites from WW_Asset and Wuthering-Waves-GameAssets.
export const achievementCategoryIcons: Partial<Record<number, string>> = {
  1: categoryIcon1,
  2: categoryIcon2,
  3: categoryIcon3,
  4: categoryIcon4,
}

export const achievementGroupIcons: Partial<Record<number, string>> = {
  1001: groupIcon005,
  1002: groupIcon005,
  1003: groupIcon005,
  1004: groupIcon004,
  1005: groupIcon016,
  1007: groupIcon017,
  1008: groupIcon017,
  1009: groupIcon017,
  1010: groupIcon017,
  1011: groupIcon020,
  1012: groupIcon020,
  1013: groupIcon020,
  1014: groupIcon020,
  1015: groupIcon022,
  1016: groupIcon022,
  1017: groupIcon023,
  1018: groupIcon023,
  2001: groupIcon007,
  2003: groupIcon012,
  2004: groupIcon010,
  2005: groupIcon007,
  2006: groupIcon007,
  2007: groupIcon010,
  2008: groupIcon007,
  2009: groupIcon010,
  3001: groupIcon014,
  3002: groupIcon015,
  3003: groupIcon015,
  3004: groupIcon011,
  3005: groupIcon006,
  3006: groupIcon015,
  3007: groupIcon015,
  3008: groupIcon006,
  3009: groupIcon019,
  3010: groupIcon015,
  3011: groupIcon006,
  3012: groupIcon015,
  4001: groupIcon002,
  4002: groupIcon009,
  4003: groupIcon021,
  5001: groupIcon013,
}

export { achievementTabIcon }
