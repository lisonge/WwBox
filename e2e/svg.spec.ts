import { readFileSync } from 'node:fs'
import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { expect, test } from '@playwright/test'
import { revealToolbarActions } from './select-helpers.ts'

test('WSvg loads bundled icons once and keeps cloned nodes independent', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/achievement')
  await expect(page.locator('.achievement-row').first()).toBeVisible()
  const icons = page.locator('svg.w-svg')
  await expect.poll(() => icons.count()).toBeGreaterThan(10)
  await expect
    .poll(() =>
      icons.evaluateAll((elements) => elements.every((element) => element.childElementCount > 0)),
    )
    .toBeTruthy()
  const rendered = await icons.evaluateAll((elements) =>
    elements.map((icon) => [icon.getAttribute('data-icon')!, icon.getAttribute('viewBox')!]),
  )
  for (const [name, viewBox] of rendered) {
    const source = readFileSync(`src/assets/svg/${name}.svg`, 'utf8')
    expect(viewBox, name).toBe(source.match(/\bviewBox="([^"]+)"/)?.[1])
  }
  expect(
    await icons.evaluateAll((elements) =>
      elements.every((element) => !element.hasAttribute('aria-hidden')),
    ),
  ).toBeTruthy()
  const sidebar = page.locator('.sidebar')
  const astrite = sidebar.locator('.archive-summary-item img')
  await expect(astrite).toHaveAttribute('src', imageLinks['astrite.png'])
  const cardAstrite = page.locator('.row-reward > img').first()
  await expect(cardAstrite).toHaveAttribute('src', (await astrite.getAttribute('src'))!)
  await cardAstrite.evaluate((image) => (image as HTMLImageElement).decode())
  const categoryIcons = sidebar.locator('.category-nav-row > span[style]')
  await expect(categoryIcons).toHaveCount(4)
  for (const category of [1, 2, 3, 4]) {
    await expect(categoryIcons.nth(category - 1)).toHaveCSS(
      'mask-image',
      `url("${imageLinks[`achievement-category-${category}.png` as keyof typeof imageLinks]}")`,
    )
  }
  const groupIcons = sidebar.locator('.sub-navigation .group-icon')
  await expect(groupIcons).toHaveCount(41)
  const masks = await groupIcons.evaluateAll((elements) =>
    elements.map((element) => getComputedStyle(element).maskImage),
  )
  expect(
    masks.filter((mask) => mask === `url("${imageLinks['achievement-group-022.png']}")`),
  ).toHaveLength(2)
  await groupIcons.evaluateAll((elements) =>
    Promise.all(
      elements.map(async (element) => {
        const image = new Image()
        image.crossOrigin = 'anonymous'
        image.src = getComputedStyle(element).maskImage.slice(5, -2)
        await image.decode()
      }),
    ),
  )
  await sidebar
    .locator('img')
    .evaluateAll((images) =>
      Promise.all(images.map((image) => (image as HTMLImageElement).decode())),
    )
  const trigger = page.locator('.w-language-switch')
  await revealToolbarActions(page)
  await trigger.click()
  await expect(page.locator('[popover] svg[data-icon="check"] > path')).toHaveCount(1)
  await page.locator('.w-select-option[data-value="en"]').click()
  await expect(page.locator('.w-select-popover')).toHaveCount(0)
  await trigger.click()
  await expect(page.locator('.w-select-option[data-value="en"]')).toHaveAttribute(
    'data-selected',
    'true',
  )
  await expect(page.locator('[popover] svg[data-icon="check"] > path')).toHaveCount(1)
  await trigger.press('Escape')
  expect(
    await page.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .filter((entry) => /\/svg(?:\.ts|-[^/]+\.js)/.test(entry.name)).length,
    ),
  ).toBe(1)
  expect(errors).toEqual([])
})
