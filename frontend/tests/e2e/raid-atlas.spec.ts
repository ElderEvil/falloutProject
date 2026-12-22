import { expect, test } from '@playwright/test'
import { mockApi, json } from './support/api'
import { standardApi, EXPLORED_ALL, VAULT } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

for (const [width, mode] of [
  [390, 'survival'],
  [1440, 'standard'],
] as const) {
  test(`${mode} atlas launch and raid log at ${width}px`, async ({ page }, testInfo) => {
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
    const target = {
      vault_id: 'other',
      number: 88,
      owner_username: 'Ada',
      is_mine: false,
      vault_mode: mode,
      coord_x: 92,
      coord_y: 84,
      raidable: true,
    }
    const raid = {
      raid_id: 'raid',
      target_vault_id: target.vault_id,
      target_number: target.number,
      target_name: 'Vault 88',
      incoming: true,
      status: 'TRAVELLING',
      created_at: new Date(Date.now() - 900000).toISOString(),
      resolves_at: new Date(Date.now() + 900000).toISOString(),
      casualties: [],
    }
    const active = [raid]
    await mockApi(
      page,
      standardApi({
        extra: [
          { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
          { path: '/api/v1/vaults/vault-1', reply: json({ ...VAULT, vault_mode: mode }) },
          {
            path: '/api/v1/map/world',
            reply: json({ width: 80, height: 80, terrain: Array(6400).fill('wasteland') }),
          },
          {
            path: '/api/v1/map/vault/vault-1',
            reply: () =>
              json({
                locations: [home],
                explored: EXPLORED_ALL,
                vault_markers: [],
                player_vaults: [
                  active.length === 1
                    ? target
                    : {
                        ...target,
                        raidable: false,
                        raid_blocked_reason: 'Your vault already has a raid in the field.',
                      },
                ],
              }),
          },
          {
            path: '/api/v1/dwellers/vault/vault-1/',
            reply: json([
              {
                id: 'd1',
                first_name: 'Bo',
                last_name: '',
                age_group: 'adult',
                status: 'idle',
                level: 5,
                health: 100,
                combat_power: 20,
              },
            ]),
          },
          {
            path: '/api/v1/vaults/vault-1/envoy/config',
            reply: json({
              raid_party_max: 3,
              raid_duration_minutes: 30,
              raid_loot_min: 100,
              raid_loot_max: 500,
              raid_loot_pct: 10,
              raid_base_xp: 30,
              raid_win_xp: 60,
            }),
          },
          {
            path: '/api/v1/vaults/vault-1/raids',
            method: 'POST',
            reply: (route) => {
              expect(route.request().postDataJSON()).toEqual({
                target_vault_id: 'other',
                dweller_ids: ['d1'],
              })
              const sent = { ...raid, raid_id: 'sent', incoming: false }
              active.push(sent)
              return json(sent, 201)
            },
          },
          {
            path: '/api/v1/vaults/vault-1/raids/other/recon',
            reply: json({ band: 'light', min_power: null, max_power_exclusive: 75 }),
          },
          { pattern: /\/raids$/, reply: () => json(active) },
        ],
      }),
      { fallback: 'array' }
    )
    await page.goto('/vault/vault-1/map')
    const findPlayers = page.getByRole('link', { name: 'Find players' })
    await expect(findPlayers).toBeInViewport()
    await expect(findPlayers).toHaveAttribute('href', '/vault/vault-1/envoy')
    await expect(page.locator('.raid-route')).toHaveCount(1)
    await page.getByRole('combobox', { name: 'Jump to map marker' }).click()
    await page.getByRole('option', { name: /Vault 88.*Ada/ }).click()
    await expect(page.locator('.map-marker.marker-selected')).toContainText('Vault 88')
    if (width < 1280) await page.getByRole('button', { name: 'Open marker list' }).click()
    await page.getByRole('tab', { name: 'Vaults' }).click()
    const row = page.getByRole('button', { name: /Vault 88.*Ada/ })
    await expect(row).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('atlas.png'), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await row.click()
    await expect(page.getByRole('button', { name: 'Open Radio Relay' })).toBeVisible()
    await page.getByRole('button', { name: 'Raid this vault' }).click()
    await expect(page.getByText(/Light · under 75 power/)).toBeVisible()
    await expect(page.getByText(/30 XP on a loss or 60 XP on a win/)).toBeVisible()
    const launch = page.getByRole('button', { name: 'SEND RAID' })
    if (mode === 'survival') {
      await expect(launch).toBeDisabled()
      await page.getByRole('switch', { name: /kill dwellers permanently/ }).click()
    }
    await launch.click()
    await expect(page.getByRole('link', { name: /RAIDING VAULT 88/ })).toBeVisible()
    await expect(page.locator('.raid-route')).toHaveCount(2)
    await expect(row).toContainText('already has a raid in the field')
    await page.screenshot({ path: testInfo.outputPath('travelling.png'), fullPage: true })
    await page.getByRole('link', { name: /INCOMING RAID FROM VAULT 88/ }).click()
    await expect(page.getByRole('tab', { name: /Raids/i })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(/Arrives in/)).toBeVisible()
  })
}

test('a long raid recording keeps the replay controls in view on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 })
  await seedSessionBeforeLoad(page)
  const raid = {
    raid_id: 'settled',
    target_name: 'Vault 88',
    target_number: 88,
    incoming: true,
    status: 'RESOLVED',
    outcome: 'attacker',
    resolved_at: new Date().toISOString(),
    casualties: ['Bo'],
    journal: Array.from({ length: 12 }, (_, i) => ({
      kind: 'hit',
      side: 'challenger',
      actor: 'Ada',
      target: i % 2 ? 'Bo' : 'Jo',
      damage: 10,
      message: 'A hit for 10.',
    })),
  }
  await mockApi(
    page,
    standardApi({
      extra: [
        { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
        { pattern: /\/raids$/, reply: json([raid]) },
      ],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/vault-1/envoy?tab=raids')
  await page.getByRole('button', { name: 'Watch the fight' }).click()
  await page.getByRole('button', { name: 'SKIP' }).click()
  await expect(page.getByRole('button', { name: 'REPLAY' })).toBeInViewport({ ratio: 1 })
})
