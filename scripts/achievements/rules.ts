import roleData from '#src/data/roles.json' with { type: 'json' }
import { readGameTable } from '../echo-map/lib/local-resources.ts'

const roles = new Map<string, number[]>()
for (const { id, names } of Object.values(roleData.roles)) {
  const name = names['zh-Hans']
  if (name) roles.set(name, [...(roles.get(name) ?? []), id])
}

const patterns: [string, RegExp, true?][] = [
  ['outroSkill', /^使用\d+次(.+)的延奏技能/],
  ['heavyAttackKill', /使用(.+?)重击击败敌人/],
  ['cookSpecialDish', /用(.+?)制作专属/],
  ['storyScenarioCharacter', /^用(.+?)通关《/, true],
  ['dodgeSpecificAttack', /^(.+?)成功闪避/],
  ['dealSpecificSkillDamage', /^使用(.+?)的【.+】造成一定量的伤害/],
  ['blockAttacks', /^使用(.+?)在格挡架势下抵御/],
  ['parrySpecificAttack', /^使用(.+?)在正确时机招架/],
  ['remainAirborneWithSpecificSkill', /^(.+?)使用.+滞空时间超过/],
  ['killInDreamState', /^(.+?)在进入梦乡后击败/],
  ['interactWithDreamingCharacter', /^和进入梦乡后的(.+?)交互/],
  ['roguePlayableCharacter', /^使用(.+?)通关一次任意难度/, true],
  ['rogueSupportCharacter', /^使用协奏角色·(.+?)挑战一次任意难度/, true],
]

export function roleRequirement(description: string, help: string[]) {
  const practice = /通关「(.+?)」的练手/.exec(description)
  if (practice) {
    const text = help.find((t) => t.includes('进入' + practice[1] + '的代码界面'))
    const name = text?.match(/通过(.+?)的共鸣能力进入/)?.[1]
    const roleIds = name && roles.get(name)
    if (!roleIds) throw Error('Unknown practice character: ' + practice[1])
    return { roleIds, requirement: 'completeHackingPractice' }
  }
  for (const [requirement, pattern, mode] of patterns) {
    const name = pattern.exec(description)?.[1]
    const roleIds = name && roles.get(name)
    if (roleIds) return { roleIds, requirement, ...(mode && { mode }) }
  }
}

type Condition = { Id: number; Type: string; LimitParams: { Key: string; Value: string }[] }
type Variable = { id: number; name: string; value: number }
type QuestNode = {
  Data: {
    FinishActions?: {
      Name: string
      Params: { VarLeft: { Keyword: string }; VarRight: { Value: number } }
    }[]
  }
}

export function exclusiveGroups(variables: Variable[], nodes: QuestNode[]) {
  const byName = new Map<string, Variable[]>()
  for (const entry of variables) byName.set(entry.name, [...(byName.get(entry.name) ?? []), entry])
  const result = new Map<number, number>()
  function pair(a: number, b: number) {
    if (a === b || result.has(a) || result.has(b))
      throw Error('Overlapping exclusive achievements: ' + [a, b])
    const group = Math.min(a, b)
    result.set(a, group)
    result.set(b, group)
  }
  const writes = new Set<string>()
  for (const { Data } of nodes) {
    for (const { Name, Params } of Data.FinishActions ?? []) {
      if (Name === 'SetVar' && Params.VarRight.Value === 1) writes.add(Params.VarLeft.Keyword)
    }
  }
  for (const [name, entries] of byName) {
    // Branch flags use 0/1 or 1/2. Other values can be sequential quest milestones.
    if (entries.length === 2) {
      const [a, b] = entries.sort((a, b) => a.value - b.value)
      if ((a.value === 0 || a.value === 1) && b.value === a.value + 1) pair(a.id, b.id)
    }
    if (entries.length !== 1 || !name.endsWith('成功')) continue
    const failure = name.slice(0, -2) + '失败'
    const other = byName.get(failure)
    if (
      other?.length === 1 &&
      entries[0].value === 1 &&
      other[0].value === 1 &&
      writes.has(name) &&
      writes.has(failure)
    )
      pair(entries[0].id, other[0].id)
  }
  return result
}

export async function readExclusiveGroups(ids: number[]) {
  const groups = await readGameTable<{ Id: number; GroupId: number[] }>(
    'bin-conditiongroup',
    'BinData/condition/conditiongroup.json',
  )
  const conditions = await readGameTable<Condition>(
    'bin-condition',
    'BinData/condition/condition.json',
  )
  const byGroup = new Map(groups.map((c) => [c.Id, c.GroupId]))
  const byId = new Map(conditions.map((c) => [c.Id, c]))
  const variables: Variable[] = []
  for (const id of ids) {
    for (const key of byGroup.get(101000000 + id) ?? []) {
      const condition = byId.get(key)
      if (condition?.Type !== 'VarDefineInt') continue
      const params = Object.fromEntries(condition.LimitParams.map((p) => [p.Key, p.Value]))
      variables.push({ id, name: params.VDName, value: Number(params.VDValueInt) })
    }
  }
  return exclusiveGroups(
    variables,
    await readGameTable<QuestNode>('bin-questnodedata', 'BinData/QuestNodeData/questnodedata.json'),
  )
}
