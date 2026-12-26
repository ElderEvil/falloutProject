import { expect, test } from '@playwright/test'

test('previews all six original APK quest-place plates', async ({ page }) => {
  await page.goto('/dev/quest-places')
  await expect(page.getByRole('heading', { name: 'Quest place plates', exact: true })).toBeVisible()
  const images = page.locator('main figure img')
  await expect(images).toHaveCount(6)
  for (const image of await images.all()) {
    await expect
      .poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth))
      .toBe(283)
    expect(await image.evaluate((node: HTMLImageElement) => node.naturalHeight)).toBe(160)
  }
})
