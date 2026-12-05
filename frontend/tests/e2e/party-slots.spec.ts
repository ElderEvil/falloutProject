import { test, expect } from '@playwright/test'

/**
 * A party row has to read as one row. Two things broke that and neither was visible to a
 * unit test: a filled slot grew with its content while an empty one did not, and the level
 * sat close enough to the name to read as part of it.
 */
test('filled and empty party slots share one height', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/party-slots.html')
  await page.waitForSelector('.party-slot.filled')

  const heights = await page.evaluate(() =>
    [...document.querySelectorAll('.party-slot')].map((slot) =>
      Math.round(slot.getBoundingClientRect().height)
    )
  )

  expect(heights).toHaveLength(3)
  // Sub-pixel rounding is of no interest; a ragged row is whole pixels.
  expect(new Set(heights).size).toBe(1)
})

test('the level is set apart from the name instead of glued to it', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/party-slots.html')
  await page.waitForSelector('.slot-level')

  const gap = await page.evaluate(() => {
    const name = document.querySelector('.slot-name')!
    const level = document.querySelector('.slot-level')!
    return level.getBoundingClientRect().left - name.getBoundingClientRect().right
  })

  // A 1.5-unit flex gap reads as a space inside the name; this asserts real separation.
  expect(gap).toBeGreaterThanOrEqual(8)
})
