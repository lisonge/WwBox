import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCatalog } from '#root/build/public-catalog.ts'
import { validateCatalog } from '../generate-catalog-data.ts'
import { versionFor } from './collect.ts'
import { exclusiveGroups, roleRequirement } from './rules.ts'
import { createAchievementView } from '#src/features/achievements/lib/model.ts'

test('only new main-menu IDs receive the current release, including on repeated syncs', () => {
  const history = new Map([
    [1, '1.0'],
    [2, null],
  ])
  assert.equal(versionFor(1, true, history, '4.0'), '1.0')
  assert.equal(versionFor(2, true, history, '4.0'), null)
  assert.equal(versionFor(3, false, history, '4.0'), null)
  const added = versionFor(4, true, history, '4.0')
  assert.equal(added, '4.0')
  history.set(4, added)
  assert.equal(versionFor(4, true, history, '4.1'), '4.0')
})

test('exclusive flags distinguish branch choices, progress and separate outcome writes', () => {
  const variables = [
    { id: 2, name: 'choice', value: 0 },
    { id: 1, name: 'choice', value: 1 },
    { id: 3, name: 'progress', value: 2 },
    { id: 4, name: 'progress', value: 35 },
    { id: 5, name: '任务成功', value: 1 },
    { id: 6, name: '任务失败', value: 1 },
  ]
  const nodes = ['任务成功', '任务失败'].map((Keyword) => ({
    Data: {
      FinishActions: [{ Name: 'SetVar', Params: { VarLeft: { Keyword }, VarRight: { Value: 1 } } }],
    },
  }))
  assert.deepEqual(
    exclusiveGroups(variables, nodes.slice(0, 1)),
    new Map([
      [1, 1],
      [2, 1],
    ]),
  )
  assert.deepEqual(
    exclusiveGroups(variables, nodes),
    new Map([
      [1, 1],
      [2, 1],
      [5, 5],
      [6, 5],
    ]),
  )
})

test('character rules match names and practice help, ignoring generic dodges', () => {
  assert.equal(roleRequirement('累积成功闪避50次。', []), undefined)
  assert.deepEqual(
    roleRequirement('通关「入侵协议」的练手。', ['通过露西的共鸣能力进入入侵协议的代码界面。']),
    {
      roleIds: [1511],
      requirement: 'completeHackingPractice',
    },
  )
})

test('published achievements preserve versions, role conditions and exclusions in the public catalog', async () => {
  const source = await readCatalog()
  const catalog = validateCatalog(source)
  const items = new Map(catalog.achievements.map((item) => [item.id, item]))
  assert.equal(items.get(201196)?.version, null)
  assert.equal(items.get(200813)?.exclusiveGroupId, 200812)
  assert.equal(items.get(302125)?.version, '4.0')
  assert.deepEqual(items.get(302125)?.roleRequirement, {
    roleIds: [1513],
    requirement: 'outroSkill',
  })
  const preview = createAchievementView(catalog)
  assert.deepEqual(preview.excludedItems.map((x) => x.id).sort(), [200704, 201196, 201541, 400205])
})
