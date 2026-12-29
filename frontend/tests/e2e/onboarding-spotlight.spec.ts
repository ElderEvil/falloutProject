import { test, expect, type Page } from '@playwright/test'
import { json, mockApi as mockRoutes } from './support/api'
import { AUTH_USER, standardApi, vault } from './support/data'
import { openAs } from './support/session'
import type { components } from '@/core/types/api.generated'
import {
  BUILD_Y_MAX,
  FLOOR_UNITS,
  LEFT_SLOT_STARTS,
  RIGHT_SLOT_STARTS,
  SHAFT_X,
  UNITS_PER_ROOM,
  Y_MAX,
} from '@/modules/rooms/models/grid'

// Browser coverage for the spotlight guide (#1001): the card and cut-out must
// coexist with the real vault UI at phone width, and the guide must yield to a
// dialog without losing the pending lesson. All backend traffic is mocked, so
// the assertions depend only on frontend markup and state.
test.use({
  locale: 'en-US',
  timezoneId: 'UTC',
  viewport: { width: 1280, height: 900 },
  // Reduced motion removes the side-panel slide, so resize/hide timing is
  // deterministic instead of racing a 300ms transition.
  reducedMotion: 'reduce',
})

const TOKEN = 'deterministic-e2e-token'

const VAULT = vault({ radio_mode: 'happiness' })

// The staffing lesson only highlights when its objective is present and eligible.
const STAFFING_OBJECTIVE = {
  id: 'obj-staffing',
  challenge: 'Match a dweller to their room',
  description: 'Do the thing.',
  progress: 0,
  total: 2,
  target_amount: 2,
  reward: '25 caps',
  is_completed: false,
  category: 'starter',
  sequence: 1,
  template_key: 'starter:assign a dweller correctly#v2',
  objective_type: 'assign_correct',
  target_entity: {},
} satisfies components['schemas']['ObjectiveRead']

const ORIENTATION_ACKNOWLEDGED = {
  version: 1,
  lessons: {
    'orientation.resources': 'acknowledged',
    'orientation.generator': 'acknowledged',
  },
  replayOrientation: false,
}

// Only the first lesson needs acknowledging to reach the generator lesson, whose
// `room-power` anchor sits in the scrollable room grid (unlike the fixed chrome).
const RESOURCES_ACKNOWLEDGED = {
  version: 1,
  lessons: { 'orientation.resources': 'acknowledged' },
  replayOrientation: false,
}

const POWER_ROOM = {
  id: 'room-1',
  vault_id: 'vault-1',
  name: 'Power Plant',
  category: 'Production',
  ability: 'strength',
  level: 1,
  max_level: 3,
  row: 0,
  col: 0,
  width: 1,
  height: 1,
  is_max_level: false,
  assigned_dwellers: [],
  production_rate: null,
  resource_type: 'power',
  build_cost: 0,
  upgrade_cost: 0,
  created_at: '2026-01-15T10:30:00Z',
  updated_at: '2026-01-15T10:30:00Z',
}

const mockApi = (page: Page) =>
  mockRoutes(
    page,
    [
      { path: '/api/v1/vaults/my', reply: json([VAULT]) },
      { path: '/api/v1/vaults/vault-1', reply: json(VAULT) },
      { path: '/api/v1/objectives/vault-1/', reply: json([STAFFING_OBJECTIVE]) },
      { path: '/api/v1/rooms/vault/vault-1/', reply: json([POWER_ROOM]) },
      {
        path: '/api/v1/rooms/grid-config/',
        reply: json({
          floor_units: FLOOR_UNITS,
          shaft_x: SHAFT_X,
          units_per_room: UNITS_PER_ROOM,
          left_slot_starts: LEFT_SLOT_STARTS,
          right_slot_starts: RIGHT_SLOT_STARTS,
          build_y_max: BUILD_Y_MAX,
          y_max: Y_MAX,
        }),
      },
      {
        path: '/api/v1/storage/vault/vault-1/items',
        reply: json({ weapons: [], outfits: [], items: [], junk: [], pets: [] }),
      },
      ...standardApi({ user: AUTH_USER, vaults: [VAULT] }),
    ],
    // Everything else the vault shell polls is benign when empty.
    { fallback: 'array' }
  )

async function openVault(page: Page, teaching?: unknown) {
  await page.addInitScript(
    (record) => {
      // Opt this vault into the orientation and seed the "What's New" key so the
      // changelog modal never races the guide.
      // Seed once: a reload must preserve progress and handoff dismissal.
      if (!window.localStorage.getItem('onboarding:v1')) {
        window.localStorage.setItem('onboarding:v1', JSON.stringify(record))
      }
      window.localStorage.setItem('fallout_changelog_last_seen', '999.0.0')
    },
    { 'vault-1': { created: true, ...(teaching ? { welcomed: true, teaching } : {}) } }
  )
  await mockApi(page)
  await openAs(page, '/vault/vault-1', { token: TOKEN, user: AUTH_USER, settle: false })
}

test.describe('Spotlight guide — vault page', () => {
  test('can return from Preferences after resuming the guide on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 720 })
    await openVault(page)
    await page.getByRole('button', { name: 'Skip tour' }).click()
    await page.getByRole('button', { name: /User menu for/ }).click()
    await page.getByText('Preferences', { exact: true }).click()
    await page.getByRole('tab', { name: 'Gameplay' }).click()
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    const toast = page.getByRole('status').filter({ hasText: 'Guide resumed for this vault' })
    await toast.getByRole('button', { name: 'Close' }).click()
    await expect(toast).toBeHidden()
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    // Tap the arrow side. A long label can leave the center clear of the drawer toggle.
    await page.getByRole('button', { name: /^Back/ }).click({ position: { x: 20, y: 16 } })
    await expect(page).toHaveURL(/\/vault\/vault-1$/)
    await expect(page.locator('.onboarding-card')).toBeVisible()
  })

  test('shows the guide and highlights an on-screen control at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openVault(page)

    await expect(page.getByText('Welcome, Overseer')).toBeVisible({ timeout: 15000 })
    await page.getByRole('button', { name: 'Start' }).click()

    const card = page.locator('.onboarding-card')
    await expect(card).toBeVisible()
    await expect(card).toContainText('Check your reserves')

    // The guide must not cover the control it points at.
    const cutout = page.locator('.onboarding-cutout')
    await expect(cutout).toBeAttached({ timeout: 10000 })
    const cutoutBox = await cutout.boundingBox()
    const cardBox = await card.boundingBox()
    expect(cutoutBox).not.toBeNull()
    expect(cardBox).not.toBeNull()
    const overlaps =
      cutoutBox!.x < cardBox!.x + cardBox!.width &&
      cutoutBox!.x + cutoutBox!.width > cardBox!.x &&
      cutoutBox!.y < cardBox!.y + cardBox!.height &&
      cutoutBox!.y + cutoutBox!.height > cardBox!.y
    expect(overlaps).toBe(false)
  })

  test('keeps the first lesson and its next action readable without scrolling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openVault(page)
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.locator('.onboarding-cutout')).toBeVisible()
    const next = page.getByText('Next: Open the Power Generator')
    await expect(next).toBeInViewport({ ratio: 1, timeout: 3000 })
  })

  test('shows an earned staffing claim without per-objective vault metadata', async ({ page }) => {
    await openVault(page, ORIENTATION_ACKNOWLEDGED)
    await page.route('**/api/v1/objectives/vault-1/**', (route) =>
      route.fulfill({ json: [{ ...STAFFING_OBJECTIVE, progress: 2 }] })
    )
    await page.reload()
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.getByRole('region', { name: 'Vault onboarding' })).toContainText('2 / 2')
      await expect(page.getByRole('button', { name: 'Claim 25 caps', exact: true })).toBeVisible()
    }
  })

  test('yields the guide to a dialog and resumes the same lesson', async ({ page }) => {
    await openVault(page)
    await expect(page.getByText('Welcome, Overseer')).toBeVisible({ timeout: 15000 })
    await page.getByRole('button', { name: 'Start' }).click()

    const card = page.locator('.onboarding-card')
    await expect(card).toBeVisible()

    // The notification panel is a dialog-role overlay; the guide must give way.
    await page.getByRole('button', { name: 'Notifications' }).click()
    await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible()
    await expect(card).toBeHidden()
    await expect(card).toHaveAttribute('aria-hidden', 'true')
    await expect(card).toHaveJSProperty('inert', true)

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Notifications' })).toHaveCount(0)
    await expect(card).toBeVisible()
    await expect(card).toContainText('Check your reserves')
  })

  test('keyboard-activates the highlighted control when it is on screen', async ({ page }) => {
    await openVault(page, ORIENTATION_ACKNOWLEDGED)

    const control = page.locator('[data-onboarding="nav-dwellers"]')
    await expect(control).toBeVisible({ timeout: 15000 })

    await control.focus()
    await expect(control).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(page).toHaveURL(/\/vault\/vault-1\/dwellers/, { timeout: 10000 })
  })

  test('offers explicit navigation at phone width when the control is hidden', async ({ page }) => {
    // Exercise a hidden anchor explicitly. A collapsed drawer can still have
    // an offscreen anchor, which correctly offers Show control instead.
    await page.setViewportSize({ width: 390, height: 844 })
    await openVault(page, ORIENTATION_ACKNOWLEDGED)
    await page.addStyleTag({
      content: '[data-onboarding="nav-dwellers"] { display: none !important }',
    })
    const dwellersAnchor = page.locator('[data-onboarding="nav-dwellers"]')
    await expect(dwellersAnchor).toHaveCount(1)
    await expect(dwellersAnchor).toBeHidden()

    await expect(page.getByRole('button', { name: 'Open Dwellers' })).toBeVisible({
      timeout: 15000,
    })
    await expect(page.locator('.onboarding-cutout--off')).toHaveCount(0)
  })

  test('re-resolves the guide when resizing hides the control', async ({ page }) => {
    await openVault(page, ORIENTATION_ACKNOWLEDGED)
    await expect(page.locator('.onboarding-cutout')).toBeAttached({ timeout: 15000 })

    // Below the desktop breakpoint the side panel collapses, hiding the anchor;
    // the detached spotlight must go and a fallback action must appear (navigate
    // when the control is gone, scroll when it is merely out of view).
    await page.setViewportSize({ width: 390, height: 844 })

    await expect(page.locator('.onboarding-cutout')).toHaveCount(0)
    await expect(
      page.locator('.onboarding-actions button', { hasText: /Open Dwellers|Show control/ })
    ).toBeVisible({ timeout: 10000 })
  })

  test('restores the spotlight after Show control scrolls the control into view', async ({
    page,
  }) => {
    // A short viewport leaves the power room below the fold while it is present
    // in the DOM, which is exactly the off-screen case the scroll path serves.
    await page.setViewportSize({ width: 1280, height: 280 })
    await openVault(page, RESOURCES_ACKNOWLEDGED)

    const showControl = page.getByRole('button', { name: 'Show control' })
    await expect(showControl).toBeVisible({ timeout: 15000 })
    await expect(page.locator('.onboarding-cutout')).toHaveCount(0)

    await showControl.click()

    await expect(page.locator('.onboarding-cutout')).toBeAttached({ timeout: 10000 })
    await expect(page.getByRole('button', { name: 'Show control' })).toHaveCount(0)
  })

  test('a housing claim welcomes the dweller and hands off to the roster', async ({ page }) => {
    await openVault(page, ORIENTATION_ACKNOWLEDGED)
    let completed = false
    const housing = {
      ...STAFFING_OBJECTIVE,
      id: 'housing',
      challenge: 'Build a Living Quarters',
      template_key: 'starter:build a living quarters#v2',
      objective_type: 'build',
      target_entity: { room_type: 'living_room' },
      progress: 1,
      total: 1,
      reward: 'dweller:Wanderer',
    }
    await page.route('**/api/v1/objectives/vault-1/**', async (route) => {
      if (route.request().url().endsWith('/housing/claim')) {
        completed = true
        return route.fulfill({ json: { progress: 1, total: 1, is_completed: true } })
      }
      return route.fulfill({ json: [{ ...housing, is_completed: completed }] })
    })
    await page.goto('/vault/vault-1/objectives')
    await page.getByRole('button', { name: 'Claim Reward', exact: true }).click()
    const celebration = page.getByRole('dialog', { name: 'Objective Complete!' })
    await expect(celebration).toContainText('Wanderer has joined your vault')
    await celebration.getByRole('button', { name: 'View dwellers' }).click()
    await expect(page).toHaveURL(/\/vault\/vault-1\/dwellers$/)
    await expect(celebration).toHaveCount(0)
  })

  test('the first-expedition handoff offers one task and stays dismissed after reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const teaching = {
      ...ORIENTATION_ACKNOWLEDGED,
      lessons: {
        ...ORIENTATION_ACKNOWLEDGED.lessons,
        'orientation.staffing': 'acknowledged',
        'orientation.housing': 'acknowledged',
        'orientation.departure': 'acknowledged',
      },
    }
    await openVault(page, teaching)
    await page.route('**/api/v1/objectives/vault-1/**', (route) =>
      route.fulfill({
        json: [
          {
            ...STAFFING_OBJECTIVE,
            id: 'departure',
            template_key: 'starter:send a dweller exploring',
            objective_type: 'explore',
            progress: 1,
            total: 1,
            is_completed: true,
          },
        ],
      })
    )
    await page.route('**/api/v1/explorations/vault/vault-1?*', (route) =>
      route.fulfill({
        json: [
          {
            id: 'first-run',
            vault_id: 'vault-1',
            dweller_id: 'wanderer',
            status: 'active',
            duration: 1,
            start_time: new Date().toISOString(),
          },
        ],
      })
    )
    await page.route('**/api/v1/storage/vault/vault-1/items', (route) =>
      route.fulfill({
        json: {
          weapons: [{ id: 'weapon', dweller_id: null }],
          outfits: [],
          items: [],
          junk: [],
          pets: [],
        },
      })
    )
    await page.reload()
    const handoff = page.getByRole('region', { name: 'First expedition handoff' })
    await expect(handoff).toContainText('While they’re away')
    await expect(handoff.getByRole('button', { name: 'Review equipment' })).toBeVisible()
    await expect(page.locator('.onboarding-cutout')).toHaveCount(0)
    await page.getByRole('button', { name: 'Notifications' }).click()
    await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible()
    await expect(handoff).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(handoff).toBeVisible()
    await handoff.getByRole('button', { name: 'Finish intro' }).click()
    await expect(handoff).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('Vault 42', { exact: true }).first()).toBeVisible()
    await expect(handoff).toHaveCount(0)
  })
})

for (const width of [1280, 390]) {
  test(`field guide claims equipment before departure at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await openVault(page, {
      ...ORIENTATION_ACKNOWLEDGED,
      lessons: {
        ...ORIENTATION_ACKNOWLEDGED.lessons,
        'orientation.staffing': 'acknowledged',
        'orientation.housing': 'acknowledged',
      },
    })
    const claimed = new Set<string>()
    const rows = [
      {
        ...STAFFING_OBJECTIVE,
        id: 'departure',
        sequence: 2,
        template_key: 'starter:send a dweller exploring',
        objective_type: 'explore',
        progress: 0,
        total: 1,
      },
      {
        ...STAFFING_OBJECTIVE,
        id: 'weapon',
        sequence: 3,
        template_key: 'starter:equip a weapon',
        objective_type: 'equip',
        progress: 1,
        total: 1,
        reward: 'outfit:Wasteland gear',
      },
      {
        ...STAFFING_OBJECTIVE,
        id: 'outfit',
        sequence: 4,
        template_key: 'starter:equip an outfit',
        objective_type: 'equip',
        progress: 1,
        total: 1,
        reward: 'dweller:Mara Voss',
      },
    ]
    await page.route('**/api/v1/objectives/vault-1/**', async (route) => {
      const match = new URL(route.request().url()).pathname.match(/\/(weapon|outfit)\/claim$/)
      if (match) {
        claimed.add(match[1]!)
        return route.fulfill({ json: { progress: 1, total: 1, is_completed: true } })
      }
      return route.fulfill({
        json: rows.map((row) => ({ ...row, is_completed: claimed.has(row.id) })),
      })
    })
    await page.reload()
    const guide = page.getByRole('region', { name: 'Vault onboarding', exact: true })
    await expect(guide.getByRole('list', { name: 'Introduction milestones' })).toBeVisible()
    await expect(guide.getByRole('heading', { name: 'Arm your explorer' })).toBeVisible()
    await expect(
      guide.getByRole('button', { name: 'Claim Wasteland gear', exact: true })
    ).toBeVisible()
    await guide.getByRole('button', { name: 'Claim Wasteland gear', exact: true }).click()
    const celebration = page.getByRole('dialog', { name: 'Objective Complete!' })
    await expect(celebration).toContainText('Wasteland gear')
    await celebration.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(guide.getByRole('heading', { name: 'Dress for the wasteland' })).toBeVisible()
    await guide.getByRole('button', { name: 'Claim Mara Voss', exact: true }).click()
    await expect(celebration).toContainText('Mara Voss has joined your vault')
    await celebration.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect(guide.getByRole('heading', { name: 'Pick your explorer' })).toBeVisible()
    expect([...claimed]).toEqual(['weapon', 'outfit'])
    await guide.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(guide.getByRole('heading', { name: 'Drag them to The Wasteland' })).toBeVisible()
    await page.reload()
    await expect(guide.getByRole('heading', { name: 'Drag them to The Wasteland' })).toBeVisible()
  })
}

for (const width of [1280, 390]) {
  test(`the housing guide yields to room placement at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 })
    await openVault(page, {
      ...ORIENTATION_ACKNOWLEDGED,
      lessons: { ...ORIENTATION_ACKNOWLEDGED.lessons, 'orientation.staffing': 'acknowledged' },
    })
    await page.route('**/api/v1/rooms/buildable/vault-1/', (route) =>
      route.fulfill({
        json: [
          { name: 'Living room', category: 'Capacity', base_cost: 100, size_min: 1, size_max: 3 },
        ],
      })
    )
    const card = page.locator('.onboarding-card')
    await expect(card).toContainText('Build another Living room')
    await page.locator('[data-onboarding="build"]').click()
    await page.locator('[data-onboarding="build-living-room"]').click()
    await expect(page.getByRole('button', { name: /Build room at row/ }).first()).toBeVisible()
    await expect(card).toBeHidden()
    await expect(card).toHaveJSProperty('inert', true)
    const cancel = page.getByRole('button', { name: 'Cancel Building', exact: true })
    await expect(cancel).toBeInViewport({ ratio: 1 })
    if (width === 390) await cancel.click()
    else await page.keyboard.press('Escape')
    await expect(card).toBeVisible()
    await expect(card).toContainText('Build another Living room')
  })
}

test('expanded housing guidance leaves a middle-screen Build control clickable', async ({
  page,
}) => {
  await openVault(page, {
    ...ORIENTATION_ACKNOWLEDGED,
    lessons: { ...ORIENTATION_ACKNOWLEDGED.lessons, 'orientation.staffing': 'acknowledged' },
  })
  await page.route('**/api/v1/objectives/vault-1/**', (route) =>
    route.fulfill({
      json: [
        {
          ...STAFFING_OBJECTIVE,
          id: 'housing',
          template_key: 'starter:build a living quarters',
          objective_type: 'build',
          progress: 1,
          total: 1,
          reward: 'dweller:Juno Pike',
        },
      ],
    })
  )
  await page.reload()
  // Move the whole dock. Its translate makes a fixed child relative to the dock, not the viewport.
  await page.addStyleTag({
    content:
      '.fixed:has(.build-control) { top: 44vh !important; right: 3rem !important; left: auto !important; bottom: auto !important; translate: none !important; }',
  })
  const guide = page.getByRole('region', { name: 'Vault onboarding', exact: true })
  await expect(guide.getByRole('button', { name: 'Claim Juno Pike', exact: true })).toBeVisible()
  const build = page.locator('[data-onboarding="build"]')
  await expect(build).toBeInViewport({ ratio: 1 })
  const target = (await build.boundingBox())!
  expect(target.y).toBeGreaterThan(page.viewportSize()!.height * 0.4)
  expect(target.y).toBeLessThan(page.viewportSize()!.height * 0.5)
  await expect
    .poll(async () => {
      const card = (await guide.boundingBox())!
      return card.y + card.height <= target.y || card.y >= target.y + target.height
    })
    .toBe(true)
  await build.click()
  const menu = page.getByRole('dialog', { name: 'Room menu' })
  await expect(menu.getByRole('button', { name: /Cancel Building/ })).toBeVisible()
})

for (const width of [1280, 390]) {
  test(`post-intro guide claims the next reward and leads to missions at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await openVault(page, {
      ...ORIENTATION_ACKNOWLEDGED,
      lessons: {
        ...ORIENTATION_ACKNOWLEDGED.lessons,
        'orientation.staffing': 'acknowledged',
        'orientation.housing': 'acknowledged',
        'orientation.departure': 'acknowledged',
      },
    })
    let collected = false
    await page.route('**/api/v1/objectives/vault-1/**', async (route) => {
      if (route.request().url().endsWith('/food/claim')) {
        collected = true
        return route.fulfill({ json: { progress: 100, total: 100, is_completed: true } })
      }
      return route.fulfill({
        json: [
          {
            ...STAFFING_OBJECTIVE,
            id: 'departure',
            sequence: 4,
            template_key: 'starter:send a dweller exploring#v3',
            objective_type: 'explore',
            progress: 1,
            total: 1,
            is_completed: true,
          },
          {
            ...STAFFING_OBJECTIVE,
            id: 'food',
            sequence: 12,
            template_key: 'starter:produce 100 food#v3',
            challenge: 'Produce 100 Food',
            objective_type: 'collect',
            target_entity: { resource_type: 'food' },
            progress: 100,
            total: 100,
            reward: 'dweller:Theo Mercer',
            is_completed: collected,
          },
          {
            ...STAFFING_OBJECTIVE,
            id: 'first-mission',
            sequence: 17,
            template_key: 'starter:complete first quest mission#v3',
            challenge: 'Complete your first mission',
            objective_type: 'expedition',
            progress: 0,
            total: 1,
            reward: '300 caps',
          },
        ],
      })
    })
    await page.reload()
    await page
      .getByRole('region', { name: 'First expedition handoff', exact: true })
      .getByRole('button', { name: 'Finish intro', exact: true })
      .click()
    const guide = page.getByRole('region', { name: 'Vault guide', exact: true })
    await expect(guide).toContainText('Produce 100 Food')
    // The optional guide stays open on the vault floor. It must leave the dock usable.
    await page.locator('[data-onboarding="build"]').click({ trial: true, timeout: 3000 })
    await page.reload()
    await expect(
      page.getByRole('region', { name: 'First expedition handoff', exact: true })
    ).toHaveCount(0)
    await guide.getByRole('button', { name: 'Claim Theo Mercer', exact: true }).click()
    const celebration = page.getByRole('dialog', { name: 'Objective Complete!' })
    await expect(celebration).toContainText('Theo Mercer has joined your vault')
    await celebration.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect(guide).toContainText('Complete your first mission')
    await guide.getByRole('button', { name: 'Choose mission', exact: true }).click()
    await expect(page).toHaveURL(/\/vault\/vault-1\/quests$/)
    await expect(guide).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Completed' })).toBeInViewport({ ratio: 1 })
    await page.goBack()
    await expect(guide).toContainText('Complete your first mission')
    await guide.getByRole('button', { name: 'Hide guide', exact: true }).click()
    await page.reload()
    await expect(guide).toHaveCount(0)
  })
}

test('short landscape windows let pointer users scroll to the guide actions', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await openVault(page)
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Vault onboarding', exact: true })
  await expect(page.locator('.onboarding-cutout')).toBeAttached()
  await guide.hover()
  await page.mouse.wheel(0, 1000)
  const skip = guide.getByRole('button', { name: 'Skip tour', exact: true })
  await expect
    .poll(async () => {
      const card = (await guide.boundingBox())!
      const button = (await skip.boundingBox())!
      return button.y >= card.y && button.y + button.height <= card.y + card.height
    })
    .toBe(true)
  await skip.click()
  await expect(guide).toBeHidden()
})
