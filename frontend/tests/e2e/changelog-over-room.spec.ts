import { expect, test, type Page } from '@playwright/test'
import { json, mockApi, serveStatic } from './support/api'
import { GRID_CONFIG, standardApi, VAULT } from './support/data'
import { openAs } from './support/session'

const DINER = {
  id: 'diner',
  name: 'Diner',
  category: 'production',
  coordinate_x: 0,
  coordinate_y: 0,
  size: 3,
  size_min: 3,
  tier: 1,
  vault_id: 'vault-1',
}

async function openVault(page: Page, path: string, lastSeen: string) {
  await serveStatic(page)
  await mockApi(
    page,
    [
      ...standardApi(),
      { path: '/api/v1/vaults/vault-1', reply: json(VAULT) },
      { path: '/api/v1/rooms/grid-config/', reply: json(GRID_CONFIG) },
      { path: '/api/v1/rooms/vault/vault-1/', reply: json([DINER]) },
      {
        path: '/api/v1/game/vaults/vault-1/incidents',
        reply: json({ vault_id: 'vault-1', incident_count: 0, incidents: [] }),
      },
      {
        path: '/api/v1/storage/vault/vault-1/items',
        reply: json({ weapons: [], outfits: [], items: [], junk: [], pets: [] }),
      },
      { path: '/api/v1/petition/vault/vault-1', reply: json({ cases: [] }) },
      {
        path: '/api/v1/system/changelog',
        reply: json([
          {
            version: '900.0.0',
            date: '2026-12-24',
            date_display: '2026-12-24',
            changes: [{ category: 'Fixed', description: 'Doors close again' }],
          },
        ]),
      },
    ],
    { fallback: 'array' }
  )
  await page.addInitScript((version) => {
    // Signing in marks the changelog as read, so every load sets the version this test needs.
    localStorage.setItem('fallout_changelog_last_seen', version)
    // Hold the changelog's one-second timer until the test has the room open.
    const setTimer = window.setTimeout
    window.setTimeout = ((run: () => void, delay?: number) =>
      delay === 1000
        ? setTimer(() => window.addEventListener('show-changelog', run, { once: true }))
        : setTimer(run, delay)) as typeof window.setTimeout
  }, lastSeen)
  await openAs(page, path, { settle: false })
}

const room = (page: Page) => page.getByRole('dialog').filter({ hasText: 'Diner' })
const news = (page: Page) => page.getByRole('heading', { name: "What's new" })

for (const [way, close] of [
  [
    'the X',
    (page: Page) =>
      page
        .getByRole('button', { name: /^Close/ })
        .last()
        .click(),
  ],
  ['Got it!', (page: Page) => page.getByRole('button', { name: 'Got it!' }).click()],
  ['the backdrop', (page: Page) => page.mouse.click(5, 5)],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
] as const) {
  test(`${way} closes the changelog and keeps the open room`, async ({ page }) => {
    await openVault(page, '/vault/vault-1?roomId=diner', '0.0.1')
    await expect(room(page)).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('show-changelog')))
    await expect(news(page)).toBeVisible()
    await expect(page.getByText('Doors close again')).toBeVisible()
    await close(page)
    await expect(news(page)).toHaveCount(0)
    await expect(room(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

test('a room link opens the room once and leaves the overview address behind', async ({ page }) => {
  await openVault(page, '/vault/vault-1?roomId=diner', '999.0.0')
  await expect(room(page)).toBeVisible()
  await expect(page).toHaveURL(/\/vault\/vault-1$/)
  await page.keyboard.press('Escape')
  await expect(room(page)).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Diner' })).toBeVisible()
  await page.waitForTimeout(1000)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
