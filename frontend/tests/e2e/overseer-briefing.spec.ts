import { test, expect, type Page } from '@playwright/test'
import { json, mockApi, sse } from './support/api'
import { AUTH_USER, GRID_CONFIG, vault as vaultFixture } from './support/data'
import { openAs } from './support/session'

const CRITICAL_WATER = { type: 'critical_water', message: 'Water reserves are critical' }

const vault = vaultFixture({
  created_at: '2026-08-22T00:00:00Z',
  updated_at: '2026-08-22T00:00:00Z',
  resource_warnings: [
    { type: 'critical_power', message: 'Power critically low!' },
    { type: 'low_food', message: 'Food running low' },
    CRITICAL_WATER,
  ],
})

const dwellers = [
  {
    id: 'dweller-1',
    first_name: 'Ada',
    last_name: 'Wells',
    thumbnail_url: null,
    level: 4,
    health: 100,
    max_health: 100,
    radiation: 0,
    happiness: 90,
    room_id: null,
    status: 'exploring',
    age_group: 'adult',
    gender: 'female',
    strength: 5,
    perception: 6,
    endurance: 5,
    charisma: 4,
    intelligence: 7,
    agility: 6,
    luck: 4,
  },
  {
    id: 'dweller-2',
    first_name: 'Boone',
    last_name: 'Cole',
    thumbnail_url: null,
    level: 3,
    health: 100,
    max_health: 100,
    radiation: 0,
    happiness: 76,
    room_id: null,
    status: 'exploring',
    age_group: 'adult',
    gender: 'male',
    strength: 7,
    perception: 5,
    endurance: 6,
    charisma: 3,
    intelligence: 4,
    agility: 5,
    luck: 4,
  },
  {
    id: 'dweller-3',
    first_name: 'Casey',
    last_name: 'Stone',
    thumbnail_url: null,
    level: 5,
    health: 100,
    max_health: 100,
    radiation: 0,
    happiness: 80,
    room_id: 'room-1',
    status: 'training',
    age_group: 'adult',
    gender: 'female',
    strength: 6,
    perception: 5,
    endurance: 7,
    charisma: 4,
    intelligence: 6,
    agility: 5,
    luck: 5,
  },
]

const explorations = ['dweller-1', 'dweller-2'].map((dwellerId, index) => ({
  id: `exploration-${index + 1}`,
  vault_id: 'vault-1',
  dweller_id: dwellerId,
  status: 'active',
  start_time: new Date().toISOString(),
  end_time: null,
  duration: 8,
  events: [],
  loot_collected: [],
  total_distance: 12,
  total_caps_found: 20,
  enemies_encountered: 1,
  created_at: '2026-08-22T00:00:00Z',
  updated_at: '2026-08-22T00:00:00Z',
  dweller_strength: 5,
  dweller_perception: 5,
  dweller_endurance: 5,
  dweller_charisma: 5,
  dweller_intelligence: 5,
  dweller_agility: 5,
  dweller_luck: 5,
  stimpaks: 1,
  radaways: 0,
}))

const incidents = ['incident-1', 'incident-2'].map((id, index) => ({
  id,
  vault_id: 'vault-1',
  room_id: 'room-1',
  room_name: 'Power Generator',
  type: index ? 'radroach_infestation' : 'raider_attack',
  status: 'active',
  difficulty: 3,
  start_time: new Date().toISOString(),
  end_time: null,
  duration: 600,
  elapsed_time: 90,
  damage_dealt: 10,
  enemies_defeated: 1,
  loot: null,
  unclaimed_loot: [],
  rooms_affected: ['room-1'],
  spread_count: 0,
  family: index ? 'infestation' : 'intrusion',
  objective: 'defeat',
  progress: { current: 1, target: 3, label: 'Enemies defeated' },
  risk: { kind: index ? 'infestation' : 'intrusion', rooms_affected: 1 },
  response: { label: 'Respond to active incidents' },
  events: [],
  created_at: '2026-08-22T00:00:00Z',
  updated_at: '2026-08-22T00:00:00Z',
}))

const rooms = [
  {
    id: 'overseer-office',
    vault_id: 'vault-1',
    name: "Overseer's Office",
    category: 'quests',
    ability: null,
    tier: 1,
    capacity: 0,
    size: 6,
    size_min: 6,
    size_max: 6,
    coordinate_x: 0,
    coordinate_y: 0,
    image_url: null,
    t2_upgrade_cost: 3500,
    t3_upgrade_cost: 15000,
  },
  {
    id: 'room-1',
    vault_id: 'vault-1',
    name: 'Power Generator',
    category: 'production',
    ability: 'strength',
    tier: 1,
    capacity: 2,
    size: 3,
    size_min: 3,
    size_max: 3,
    coordinate_x: 0,
    coordinate_y: 3,
    image_url: null,
    t2_upgrade_cost: 500,
    t3_upgrade_cost: 1500,
  },
]

const mockVaultApi = (page: Page) =>
  mockApi(
    page,
    [
      { path: '/api/v1/users/me', reply: json(AUTH_USER) },
      { path: '/api/v1/auth/oauth/providers', reply: json({ google: false, github: false }) },
      { path: '/api/v1/objectives/vault-1/', reply: json([]) },
      {
        path: '/api/v1/petition/vault/vault-1',
        reply: json({ capacity: 1, overseer: null, cases: [] }),
      },
      {
        path: '/api/v1/storage/vault/vault-1/items',
        reply: json({ weapons: [], outfits: [], junk: [], items: [] }),
      },
      {
        path: '/api/v1/vaults/vault-1/caravan',
        reply: json({
          status: 'away',
          merchant: null,
          departure_at: null,
          next_arrival_at: vault.updated_at,
          stock: [],
          bottle_caps: 0,
        }),
      },
      { path: '/api/v1/relationships/vault/vault-1', reply: json([]) },
      { path: '/api/v1/game/balance', reply: json({ resource: { base_production_rate: 0.0003 } }) },
      {
        path: '/api/v1/game/vaults/vault-1/presence',
        method: 'POST',
        reply: json({ vault_id: vault.id, last_presence_at: vault.updated_at }),
      },
      { path: '/api/v1/vaults/my', reply: json([vault]) },
      { path: '/api/v1/vaults/vault-1', reply: json(vault) },
      { path: '/api/v1/rooms/vault/vault-1/', reply: json(rooms) },
      { path: '/api/v1/dwellers/vault/vault-1/', reply: json(dwellers) },
      {
        prefix: '/api/v1/dwellers/',
        reply: (_route, url) =>
          json({
            ...dwellers.find((entry) => url.pathname.endsWith(entry.id)),
            weapon: null,
            outfit: null,
          }),
      },
      { path: '/api/v1/explorations/vault/vault-1', reply: json(explorations) },
      {
        path: '/api/v1/game/vaults/vault-1/game-state',
        reply: json({ is_paused: true, total_game_time: 3600, paused_at: null }),
      },
      {
        path: '/api/v1/game/vaults/vault-1/incidents',
        reply: json({ vault_id: 'vault-1', incident_count: incidents.length, incidents }),
      },
      {
        prefix: '/api/v1/game/vaults/vault-1/incidents/',
        reply: (_route, url) =>
          url.pathname.endsWith('/team')
            ? json([])
            : json(incidents.find(({ id }) => url.pathname.endsWith(id)) ?? incidents[0]),
      },
      {
        path: '/api/v1/users/me/profile',
        reply: json({
          id: 'user-1',
          email: 'overseer@vault-tec.com',
          username: 'overseer',
          is_active: true,
          is_superuser: true,
        }),
      },
      {
        path: '/api/v1/system/features',
        reply: json({ race_mechanics: true, faction_mechanics: true }),
      },
      { path: '/api/v1/rooms/grid-config/', reply: json(GRID_CONFIG) },
      { path: '/api/v1/notifications/unread-count', reply: json({ count: 0 }) },
      { path: '/api/v1/notifications/', reply: json([]) },
      { prefix: '/api/v1/stream/', reply: sse() },
    ],
    // An unhandled request means the mock no longer covers the screen under test.
    { fallback: 'throw' }
  )

test('authenticated vault route keeps the briefing in the Overseer’s Office', async ({ page }) => {
  await mockVaultApi(page)
  await openAs(page, '/vault/vault-1', { token: 'deterministic-e2e-token', settle: false })

  const office = page.getByRole('button', { name: /Overseer's Office/i })
  await expect(office).toBeVisible()
  await expect(page.locator('.overseer-briefing')).toHaveCount(0)

  await office.click()
  await page.getByRole('tab', { name: 'Vault briefing' }).click()
  const briefing = page.locator('.overseer-briefing')
  await expect(briefing).toBeVisible()
  await expect(briefing).toContainText('VAULT STATUS')
  await expect(briefing).toContainText('VAULT 42')
  await expect(briefing).toContainText('2 INCIDENTS REQUIRE RESPONSE')
  await expect(briefing).toContainText('3 active operations')
  await expect(briefing).toContainText('Water reserves are critical')

  await briefing.getByRole('button', { name: 'Respond to active incidents' }).click()
  await expect(page.getByRole('heading', { name: 'RAIDER ATTACK', exact: true })).toBeVisible()
})

for (const width of [1280, 390]) {
  test('reviews every warning and opens the generator at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await mockVaultApi(page)
    await openAs(page, '/vault/vault-1', { token: 'deterministic-e2e-token' })
    await page.getByRole('button', { name: /Overseer's Office/i }).click()
    await page.getByRole('tab', { name: 'Vault briefing' }).click()
    const briefing = page.locator('.overseer-briefing')
    await expect(briefing).toContainText('Water reserves are critical')
    await expect(briefing).not.toContainText('Food running low')
    await briefing.getByRole('button', { name: /view all/i }).click()
    await expect(briefing).toContainText('Food running low')
    await expect(briefing.getByRole('link', { name: /review food/i })).toHaveAttribute(
      'href',
      '/vault/vault-1/dwellers'
    )
    await briefing.getByRole('link', { name: /review power/i }).click()
    await expect(briefing).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /Power Generator/i })).toBeVisible()
  })
}

for (const category of ['starter', 'achievement']) {
  test(`reviews ready objectives in ${category} without collecting or exposing locked rewards`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 720 })
    await mockVaultApi(page)
    const reward = {
      progress: 1,
      total: 1,
      target_amount: 1,
      is_completed: false,
      reward: '50 caps',
      objective_type: 'collect',
      challenge: 'Produce power',
      vault_id: 'vault-1',
    }
    await page.route('**/api/v1/objectives/vault-1/**', (route) =>
      route.fulfill({
        json: [
          { ...reward, id: 'early', category },
          { ...reward, id: 'later', category: 'daily', progress: category === 'starter' ? 1 : 0 },
        ],
      })
    )
    await openAs(page, '/vault/vault-1', { token: 'deterministic-e2e-token', settle: false })
    await page.getByRole('button', { name: /Overseer's Office/i }).click()
    await page.getByRole('tab', { name: 'Vault briefing' }).click()
    await expect(page.getByRole('button', { name: 'Respond to active incidents' })).toBeVisible()
    await page.getByRole('link', { name: 'Review 1 objective reward' }).click({ timeout: 3500 })
    await expect(page).toHaveURL(/\/vault\/vault-1\/objectives/)
    await expect(page.getByRole('button', { name: 'Claim Reward', exact: true })).toBeVisible()
  })
}
