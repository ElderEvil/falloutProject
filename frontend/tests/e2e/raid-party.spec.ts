import { expect, test } from '@playwright/test'
import { json, mockApi } from './support/api'
import { standardApi, VAULT } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

test('a large raid party roster stays usable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await seedSessionBeforeLoad(page)
  const roster = Array.from({ length: 30 }, (_, i) => ({
    id: `d${i}`,
    first_name: `Scout ${i}`,
    level: 7,
    age_group: 'adult',
    status: 'idle',
    health: 42,
    max_health: 70,
    combat_power: 20 + i,
  }))
  await mockApi(
    page,
    standardApi({
      extra: [
        { path: '/api/v1/vaults/vault-1', reply: json({ ...VAULT, vault_mode: 'survival' }) },
        { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
        { path: '/api/v1/dwellers/vault/vault-1/', reply: json(roster) },
        {
          path: '/api/v1/vaults/vault-1/envoy/signals',
          reply: json([
            {
              vault_id: 'other',
              number: 7,
              owner_username: 'Bea',
              status: 'WAR',
              standing: -25,
              distance: 1,
            },
          ]),
        },
      ],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/vault-1/envoy')
  await page.getByRole('button', { name: 'RAID VAULT 7' }).click()
  const sheet = page.getByRole('dialog')
  const send = sheet.getByRole('button', { name: 'SEND RAID' })
  await expect(sheet).toContainText('3 / 3 selected')
  await expect(send).toBeInViewport({ ratio: 1 })
  await expect(send).toBeDisabled()
  await sheet.getByRole('switch', { name: /kill dwellers permanently/ }).click()
  await send.click({ trial: true, timeout: 3000 })
  await sheet.getByRole('searchbox', { name: 'Search raid roster' }).fill('scout 29')
  await sheet.getByRole('button', { name: 'Remove Scout 1 from party' }).click()
  await sheet.getByRole('button', { name: /Scout 29 Level/ }).click()
  await expect(sheet).toContainText('3 / 3 selected · Power 91')
  await expect(send).toBeInViewport({ ratio: 1 })
  await expect(sheet.getByText('HP 42 / 70')).toBeVisible()
})
