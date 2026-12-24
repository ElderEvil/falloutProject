import { expect, test } from '@playwright/test'
import { json, mockApi } from './support/api'
import { standardApi } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

const DWELLER_ID = '11111111-1111-4111-8111-111111111111'
const now = Date.now()
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString()

const dweller = {
  id: DWELLER_ID,
  vault_id: 'vault-1',
  first_name: 'Ada',
  last_name: 'Vance',
  gender: 'female',
  rarity: 'rare',
  age_group: 'adult',
  status: 'exploring',
  level: 12,
  health: 80,
  max_health: 120,
  weapon: { name: 'Hunting Rifle' },
  outfit: { name: 'Leather Armor' },
  pet: null,
}

const exploration = {
  id: 'exploration-1',
  vault_id: 'vault-1',
  dweller_id: DWELLER_ID,
  status: 'active',
  start_time: iso(-3_600_000),
  end_time: iso(7_200_000),
  return_started_at: null,
  return_completes_at: null,
  duration: 3,
  events: [],
  loot_collected: [],
  total_distance: 14,
  total_caps_found: 120,
  enemies_encountered: 3,
  stimpaks: 2,
  radaways: 1,
  carry_capacity: 12,
  pack_slots_used: 4,
  dweller_strength: 6,
}

// Below md the side panel is an off-canvas drawer: the page must not reserve its 240px column.
test('an active explorer fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSessionBeforeLoad(page)
  await mockApi(
    page,
    standardApi({
      extra: [
        { pattern: /^\/api\/v1\/explorations\/vault\/vault-1\/?$/, reply: json([exploration]) },
        { pattern: /^\/api\/v1\/dwellers\/vault\/vault-1\/?$/, reply: json([dweller]) },
        { pattern: new RegExp(`^/api/v1/dwellers/${DWELLER_ID}/?$`), reply: json(dweller) },
      ],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/vault-1/exploration')

  await expect(page.getByText('Ada Vance')).toBeVisible()
  const card = await page.locator('.explorer-card').boundingBox()
  expect(card!.x).toBeGreaterThanOrEqual(0)
  expect(card!.x + card!.width).toBeLessThanOrEqual(390)
  // Nothing on the page, tabs included, may push it wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: 'Recall' }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: 'Recall' })).toBeInViewport({ ratio: 1 })
})
