import { test, expect } from '@playwright/test'

/**
 * The room worker picker once opened empty: it rendered a page of exclusions because the
 * roster it counted from was never loaded. Unit tests seeded a store directly, so only a
 * mounted picker could have caught it.
 */
test('the picker offers every unposted dweller', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/room-picker.html')
  await page.waitForSelector('.dweller-picker')

  await expect(page.locator('.dweller-list-row')).toHaveCount(3)
  await expect(page.locator('.dweller-picker')).toContainText('Ann Resident')
  await expect(page.locator('.picker-blocked')).toHaveCount(0)
  // Occupancy is known here, so the picker has no reason to hedge.
  await expect(page.locator('.picker-note')).toHaveCount(0)
})

test('a full room refuses the candidates and says why', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/room-picker.html?full=1')
  await page.waitForSelector('.dweller-picker')

  await expect(page.locator('.dweller-list-row')).toHaveCount(0)
  const reasons = page.locator('.blocked-reason')
  await expect(reasons.first()).toHaveText('Room is full')
  await expect(reasons).toHaveCount(3)
})
