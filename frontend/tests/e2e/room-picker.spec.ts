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
  // The stat is the reason the picker exists; a missing SPECIAL value once rendered as a
  // zero-width chip, which read as "the picker is broken" rather than "the row is wrong".
  await expect(page.locator('.picker-room-stat__value').first()).toHaveText('9')
  await expect(page.locator('.picker-blocked')).toHaveCount(0)
  // Occupancy is known here, so the picker has no reason to hedge.
  await expect(page.locator('.picker-note')).toHaveCount(0)
})

test('every candidate stays on one line, narrow modal or wide', async ({ page }) => {
  for (const width of [380, 700]) {
    await page.goto('/tests/e2e/fixtures/room-picker.html')
    await page.waitForSelector('.dweller-list-row')
    await page.evaluate((w) => {
      document.querySelector('#app')!.setAttribute('style', `width: ${w}px`)
    }, width)

    const heights = await page.$$eval('.dweller-list-row', (rows) =>
      rows.map((row) => Math.round(row.getBoundingClientRect().height))
    )

    expect(new Set(heights).size, `ragged rows at ${width}px`).toBe(1)
    // A wrapped candidate measured 94px; one line is about 61px.
    expect(heights[0], `row wrapped onto two lines at ${width}px`).toBeLessThanOrEqual(70)
  }
})

test('a full room refuses the candidates and says why', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/room-picker.html?full=1')
  await page.waitForSelector('.dweller-picker')

  await expect(page.locator('.dweller-list-row')).toHaveCount(0)
  const reasons = page.locator('.blocked-reason')
  await expect(reasons.first()).toHaveText('Room is full')
  await expect(reasons).toHaveCount(3)
})
