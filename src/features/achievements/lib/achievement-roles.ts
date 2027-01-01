import type { Achievement } from '#src/core/catalog/model.ts'
import roleData from '#src/data/roles.json' with { type: 'json' }

type Role = {
  id: number
  names: Record<string, string | null>
  avatarUrl: string
}

const roles: Partial<Record<number, Role>> = roleData.roles

// Pick one gender for the lifetime of the page. The pairs are male and female for each element.
const useMaleRoverAvatar = Math.random() < 0.5
const preferredRoverRoleIds = new Map<number, number>(
  [
    [1501, 1502],
    [1605, 1604],
    [1406, 1408],
    [1309, 1310],
  ].map(([male, female]) => (useMaleRoverAvatar ? [female, male] : [male, female])),
)

export function getAchievementRoles(requirement: Achievement['roleRequirement'], language: string) {
  if (!requirement) return

  const eligibleRoles = requirement.roleIds.flatMap((roleId) => {
    const role = roles[roleId]
    return role ? [role] : []
  })
  if (eligibleRoles.length === 0) return

  const names = [...new Set(eligibleRoles.map(({ names }) => names[language] ?? names.en))].filter(
    (name) => name !== null,
  )
  const value0 = new Intl.ListFormat(language, { type: 'disjunction' }).format(names)
  const requirementKey = requirement.mode
    ? 'ui.achievementModeRole'
    : requirement.requirement === 'interactWithDreamingCharacter'
      ? 'ui.achievementInteractionRole'
      : 'ui.achievementRequiredRole'

  const avatars = eligibleRoles.filter(({ id: roleId }) => {
    const preferredId = preferredRoverRoleIds.get(roleId)
    return preferredId === undefined || !eligibleRoles.some(({ id }) => id === preferredId)
  })
  return { avatars, requirementKey, value0 }
}
