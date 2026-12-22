import { expect, test } from '@playwright/test'
import { mockApi } from './support/api'
import { standardApi } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

test('mobile atlas keeps camera controls off the map and preserves layer choices', async ({
  page,
}) => {
  // Software WebGL can take several seconds per frame on CI.
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSessionBeforeLoad(page)
  await mockApi(page, standardApi())
  await page.goto('/terrain-atlas')
  const camera = page.getByRole('group', { name: 'Camera' })
  await expect(camera).toBeVisible({ timeout: 20_000 })
  const frame = await page.locator('.terrain-frame').boundingBox()
  expect(frame!.height).toBeGreaterThanOrEqual(320)
  expect((await camera.boundingBox())!.y).toBeGreaterThanOrEqual(frame!.y + frame!.height)

  const layers = page.getByRole('button', { name: 'Layers' })
  const roads = page.getByRole('button', { name: /Roads/ })
  await expect(roads).toBeHidden()
  await layers.click()
  await roads.click()
  await page.getByRole('button', { name: 'Legend' }).click()
  await expect(layers).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('Biomes', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('Biomes', { exact: true })).toBeHidden()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(roads).toBeVisible()
  await expect(roads).toHaveAttribute('aria-pressed', 'false')
})
