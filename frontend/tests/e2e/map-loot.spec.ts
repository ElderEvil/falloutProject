import { expect, test } from '@playwright/test'
import { mockApi, json, staticFile } from './support/api'
import { standardApi, EXPLORED_ALL, VAULT } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

for (const width of [390, 1440]) {
  test(`find a missing bobblehead from a filtered atlas at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await seedSessionBeforeLoad(page)
    const home = {
      vault_id: VAULT.id,
      id: 'home',
      name: 'Vault 42',
      type: 'home_vault',
      coord_x: 80,
      coord_y: 80,
      dwellers: [],
      is_unlocked: true,
    }
    const museum = {
      ...home,
      id: 'museum',
      name: 'Museum of Freedom',
      type: 'discovery',
      coord_x: 92,
      action: 'salvage',
    }
    const mill = {
      ...museum,
      id: 'mill',
      name: 'Mill',
      coord_x: 65,
      action: 'clear',
      clear_state: {
        clearable: true,
        cleared: false,
        tier: 1,
        time_remaining_seconds: 0,
        loot_preview: [
          { item_type: 'junk', rarity: 'common', junk_types: ['steel'], weapon_types: [] },
        ],
      },
    }
    const cabinet = {
      set: 'bobbleheads',
      name: 'Full Cabinet',
      held: 1,
      required: 7,
      active: false,
      bonus_label: '+5% production',
      items: [
        'Strength',
        'Perception',
        'Endurance',
        'Charisma',
        'Intelligence',
        'Agility',
        'Luck',
      ].map((stat) => ({
        key: stat,
        name: `${stat} Bobblehead`,
        image: `bobblehead_images/${stat.toLowerCase()}.png`,
        found: stat === 'Strength',
        location_id: stat === 'Perception' ? 'museum' : null,
      })),
    }
    await mockApi(
      page,
      standardApi({
        extra: [
          { path: '/api/v1/vaults/vault-1', reply: json(VAULT) },
          {
            path: '/api/v1/dwellers/vault/vault-1/',
            reply: json([
              {
                id: 'd1',
                first_name: 'Ada',
                last_name: 'Lane',
                age_group: 'adult',
                is_adult: true,
                status: 'idle',
                level: 5,
                health: 100,
              },
            ]),
          },
          {
            path: '/api/v1/map/world',
            reply: json({ width: 80, height: 80, terrain: Array(6400).fill('wasteland') }),
          },
          {
            path: '/api/v1/map/vault/vault-1',
            reply: json({
              locations: [home, museum, mill],
              explored: EXPLORED_ALL,
              vault_markers: [],
              collectible_sets: [cabinet],
            }),
          },
        ],
      }),
      { fallback: 'array' }
    )
    await page.route('**/static/bobblehead_images/*', (route) =>
      route.fulfill({
        path: staticFile(new URL(route.request().url()).pathname.slice('/static/'.length)),
      })
    )
    await page.goto('/vault/vault-1/map')
    const loot = page.getByRole('combobox', { name: 'Filter by possible loot' })
    await loot.click()
    await page.getByRole('option', { name: 'Missing bobbleheads (1)' }).click()
    await expect(page.locator('.map-marker')).toContainText([/Museum of Freedom/])
    await page.getByRole('combobox', { name: 'Jump to map marker' }).click()
    await page.getByRole('option', { name: 'Museum of Freedom' }).click()
    await loot.click()
    await page.getByRole('option', { name: 'Steel (1)' }).click()
    await expect(page.locator('.map-marker')).toContainText([/Mill/])
    if (width < 1280) await page.getByRole('button', { name: 'Open marker list' }).click()
    await page.getByRole('tab', { name: 'Sets' }).click()
    const sets = page.getByRole('region', { name: 'Collectible sets' })
    await expect(sets.getByText('Found', { exact: true })).toBeVisible()
    await expect(sets.getByText('Location unknown')).toHaveCount(5)
    await expect(sets.getByText('+5% production')).toBeVisible()
    await expect
      .poll(() =>
        sets
          .locator('img')
          .first()
          .evaluate((el) => (el as HTMLImageElement).naturalWidth)
      )
      .toBeGreaterThan(0)
    await page.screenshot({ path: testInfo.outputPath('sets.png'), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await sets.getByRole('button', { name: 'Museum of Freedom' }).click()
    await expect(page.getByRole('dialog')).toContainText(
      'Missing collectible · Perception Bobblehead'
    )
    await expect(page.getByRole('dialog')).toContainText('Ada')
    await page.keyboard.press('Escape')
    await expect(loot).toHaveText('All loot')
  })
}
