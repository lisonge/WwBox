import { expect, test } from '@playwright/test'
import { catalogUrl } from './catalog-helpers.ts'

function requestGate() {
  let resolve!: () => void
  const promise = new Promise<void>((release) => {
    resolve = release
  })
  return { promise, resolve }
}

const quests = '/data/build/quest-catalog.json'

for (const [id, module, url, listId] of [
  ['achievements', 'AchievementsPage', catalogUrl, '成就列表'],
  ['quests', 'QuestsPage', quests, 'quest-list'],
]) {
  test(`${id} loads the module and catalog together without replacing the previous page early`, async ({
    page,
  }) => {
    const code = requestGate()
    const data = requestGate()
    const modulePath = '/src/app/' + module + '.tsx'
    let requests = 0
    await page.route(modulePath, async (route) => {
      await code.promise
      await route.continue()
    })
    await page.route(url, async (route) => {
      requests++
      await data.promise
      await route.continue()
    })
    const home = page.getByTestId('toolbox-home')
    const nav = page.getByTestId('app-nav-' + id)
    const list = page.getByTestId(listId)
    try {
      await page.goto('/')
      await expect(home).toBeVisible()
      await nav.click()
      await expect(nav).toHaveAttribute('data-selected', 'true')
      await expect.poll(() => requests).toBe(1)
      await expect(nav.getByTestId('progress-pending')).toBeVisible()
      const response = page.waitForResponse(modulePath)
      code.resolve()
      await response
      await expect(home).toBeVisible()
      await expect(list).toHaveCount(0)
    } finally {
      code.resolve()
      data.resolve()
    }
    await expect(list).toBeVisible()
    await expect(page.getByTestId('progress-pending')).toHaveCount(0)
    await page.getByTestId('app-nav-home').click()
    await expect(home).toBeVisible()
    await nav.click()
    await expect(list).toBeVisible()
    expect(requests).toBe(1)
  })
}

test('a slow direct achievement link keeps the original toolbar after loading', async ({
  page,
}) => {
  const gate = requestGate()
  await page.route(catalogUrl, async (route) => {
    await gate.promise
    await route.continue()
  })
  const toolbar = page.locator('.topbar')
  try {
    await page.goto('/achievement')
    await expect(page.getByTestId('progress-pending')).toBeVisible()
    await expect(toolbar.getByTestId('export-tool-intro')).toBeVisible()
    await toolbar.evaluate((element) => element.setAttribute('data-instance', 'original'))
  } finally {
    gate.resolve()
  }
  await expect(page.getByTestId('成就列表')).toBeVisible()
  await expect(page.getByTestId('progress-pending')).toHaveCount(0)
  await expect(toolbar).toHaveAttribute('data-instance', 'original')
})

test('quest catalog retries after failure and reloads from its own versioned cache', async ({
  page,
}) => {
  let requests = 0
  await page.route(quests, (route) =>
    ++requests === 2 ? route.continue() : route.fulfill({ status: 503 }),
  )
  await page.goto('/quest')
  await page.getByText('重新加载', { exact: true }).click()
  const list = page.getByTestId('quest-list')
  await expect(list).toHaveAttribute('data-count', '499')
  await page.reload()
  await expect(list).toHaveAttribute('data-count', '499')
  expect(requests).toBe(2)
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('wwbox-achievements')
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('exports', 'readwrite')
          const store = tx.objectStore('exports')
          const read = store.get('quest-catalog')
          read.onsuccess = () => store.put({ ...read.result, version: 'old' }, 'quest-catalog')
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          db.close()
        }
      }),
  )
  await page.reload()
  await expect(page.getByText('重新加载', { exact: true })).toBeVisible()
  expect(requests).toBe(3)
})

test('leaving a pending quest navigation does not switch pages when the catalog arrives', async ({
  page,
}) => {
  const gate = requestGate()
  await page.route(quests, async (route) => {
    await gate.promise
    await route.continue()
  })
  await page.goto('/')
  const response = page.waitForResponse(quests)
  try {
    await page.getByTestId('app-nav-quests').click()
    await expect(page.getByTestId('progress-pending')).toBeVisible()
    await page.getByTestId('app-nav-settings').click()
    await expect(page.getByTestId('settings-page')).toBeVisible()
  } finally {
    gate.resolve()
  }
  await response
  await expect(page).toHaveURL('/settings')
  await page.getByTestId('app-nav-quests').click()
  await expect(page.getByTestId('quest-list')).toBeVisible()
})
