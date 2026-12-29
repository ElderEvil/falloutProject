import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { TEST_USER } from './fixtures/auth'
import { json, mockApi, sse } from './support/api'
import { GRID_CONFIG, standardApi, vault } from './support/data'
import { open, openAs } from './support/session'

const TOKEN = 'deterministic-e2e-token'

// WCAG 2.1 A/AA is the mainstream target; axe's best-practice rules stay off so the
// gate tracks a published standard instead of tarpaulin preferences.
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

// The vault list stays empty so HomeView renders the create-vault dashboard under test.
const mockAccessibleApi = (page: Page) =>
  mockApi(page, standardApi({ user: TEST_USER, vaults: [], statistics: {} }))

/**
 * Axe over the rendered DOM: this is the only check that sees Vue templates, since
 * Oxlint's jsx-a11y plugin parses script blocks and never template markup.
 *
 * Callers wait for their own route content first. A shared icon wait is not
 * readiness: lazily imported route components mount after the shell, so axe would
 * scan an incomplete page.
 */
async function expectNoViolations(page: Page, label: string) {
  await page.evaluate(async () => {
    const transitions = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations === 1)
    await Promise.allSettled(transitions.map((animation) => animation.finished))
  })
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const summary = violations
    .map((violation) => {
      const nodes = violation.nodes.map((node) => node.target.join(' ')).join(' | ')
      return `${violation.id} (${violation.impact}) ${violation.help} -> ${nodes}`
    })
    .join('\n')

  expect(violations, `${label} accessibility violations:\n${summary}`).toEqual([])
}

test.describe('accessibility — entry routes', () => {
  test('login', async ({ page }) => {
    await mockAccessibleApi(page)
    await open(page, '/login')
    await expect(page.getByRole('button', { name: 'AUTHENTICATE' })).toBeVisible()

    await expectNoViolations(page, '/login')
  })

  test('register', async ({ page }) => {
    await mockAccessibleApi(page)
    await open(page, '/register')
    await expect(page.getByRole('button', { name: 'REGISTER OVERSEER' })).toBeVisible()

    await expectNoViolations(page, '/register')
  })

  test('home', async ({ page }) => {
    await mockAccessibleApi(page)
    await openAs(page, '/', { token: TOKEN, user: TEST_USER })

    await expect(page.getByRole('heading', { name: 'Create New Vault' })).toBeVisible()
    await expect(page.getByText('Welcome, Overseer')).toHaveCount(0)

    await expectNoViolations(page, '/')
    await page.locator('#vault-number').fill('101')
    const next = page.getByRole('button', { name: 'Continue' })
    await next.click()
    await page.locator('#boosted-start').click()
    await expectNoViolations(page, 'Boosted setup')
    await next.click()
    await expectNoViolations(page, 'Boosted review')
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByText('Survival', { exact: true }).click()
    await next.click()
    await expectNoViolations(page, 'Survival review')
  })
})

test.describe('accessibility — signed-in vault', () => {
  const home = vault()
  const screens = [
    { path: '', ready: (page: Page) => page.getByRole('button', { name: /build/i }).first() },
    { path: '/quests', ready: (page: Page) => page.getByRole('tab', { name: 'Available' }) },
    { path: '/dwellers', ready: (page: Page) => page.getByRole('heading', { level: 1 }) },
  ]

  for (const { path, ready } of screens) {
    test(`vault${path || ' overview'}`, async ({ page }) => {
      await mockApi(page, [
        ...standardApi({ user: TEST_USER, vaults: [home] }),
        { path: `/api/v1/vaults/${home.id}`, reply: json(home) },
        { path: '/api/v1/rooms/grid-config/', reply: json(GRID_CONFIG) },
        {
          path: `/api/v1/storage/vault/${home.id}/items`,
          reply: json({ weapons: [], outfits: [], items: [], junk: [], pets: [] }),
        },
        { path: `/api/v1/rooms/vault/${home.id}/`, reply: json([]) },
        { path: `/api/v1/dwellers/vault/${home.id}/`, reply: json([]) },
        { path: `/api/v1/quests/${home.id}/`, reply: json([]) },
        { path: '/api/v1/quests/', reply: json([]) },
        { prefix: '/api/v1/explorations/', reply: json([]) },
        { path: `/api/v1/petition/vault/${home.id}`, reply: json({ cases: [] }) },
        { path: `/api/v1/dwellers/vault/${home.id}/exit-requests`, reply: json([]) },
        {
          path: `/api/v1/game/vaults/${home.id}/incidents`,
          reply: json({ vault_id: home.id, incident_count: 0, incidents: [] }),
        },
        { prefix: '/api/v1/stream/', reply: sse() },
      ])
      await openAs(page, `/vault/${home.id}${path}`, {
        // Vault polling can keep the network busy. Wait for the screen-specific control below.
        settle: false,
        token: TOKEN,
        user: TEST_USER,
        dismissWhatsNew: true,
      })
      await expect(ready(page)).toBeVisible()

      await expectNoViolations(page, `vault${path}`)
      expect(await page.pageErrors()).toEqual([])
    })
  }
})
