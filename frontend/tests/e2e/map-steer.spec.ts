import { expect, test } from '@playwright/test'
import { mockApi, json } from './support/api'
import { standardApi, EXPLORED_ALL, VAULT } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

test('steer a roaming explorer by tapping open ground', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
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
  // Registry (56, 50) renders at map (89.6, 80), just east of the vault the map centres on.
  const roam = {
    id: 'run-1',
    vault_id: VAULT.id,
    dweller_id: 'd1',
    status: 'active',
    duration: 8,
    start_time: new Date().toISOString(),
    pos_x: 56,
    pos_y: 50,
    heading_degrees: 0,
    target_location_id: null,
    paused_at: null,
  }
  const redirects: unknown[] = []
  await mockApi(
    page,
    standardApi({
      extra: [
        { path: '/api/v1/vaults/vault-1', reply: json(VAULT) },
        {
          path: '/api/v1/dwellers/vault/vault-1/',
          reply: json([{ id: 'd1', first_name: 'Ada', last_name: 'Lane', status: 'exploring' }]),
        },
        {
          path: '/api/v1/map/world',
          reply: json({ width: 80, height: 80, terrain: Array(6400).fill('wasteland') }),
        },
        {
          path: '/api/v1/map/vault/vault-1',
          reply: json({ locations: [home], vault_markers: [], explored: EXPLORED_ALL }),
        },
        { path: '/api/v1/explorations/vault/vault-1', reply: json([roam]) },
        {
          path: '/api/v1/explorations/run-1/redirect',
          method: 'POST',
          reply: (route) => {
            redirects.push(route.request().postDataJSON())
            return json({ ...roam, heading_degrees: 90 })
          },
        },
      ],
    }),
    { fallback: 'array' }
  )

  await page.goto('/vault/vault-1/map')
  const explorer = page.getByRole('button', { name: /Last known/ })
  await explorer.click()
  await page
    .getByRole('dialog', { name: 'Explorer details' })
    .getByRole('button', { name: 'Steer' })
    .click()
  await expect(page.getByRole('status')).toContainText('Tap open ground to turn')

  // Tap due east of the explorer: the request carries an eastward heading.
  const box = (await explorer.boundingBox())!
  await page.mouse.click(box.x + box.width / 2 + 120, box.y + box.height / 2)
  await expect.poll(() => redirects.length).toBe(1)
  const { heading_degrees: heading } = redirects[0] as { heading_degrees: number }
  expect(heading).toBeGreaterThan(80)
  expect(heading).toBeLessThan(100)
  await expect(page.getByRole('status')).toHaveCount(0)
})
