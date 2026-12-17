import { expect, test } from '@playwright/test'
import { mockApi, json } from './support/api'
import { standardApi, EXPLORED_ALL, VAULT } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

test('a wounded guard can reach Stimpack controls without spending one', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedSessionBeforeLoad(page)
  const id = '00000000-0000-4000-8000-000000000001'
  const guard = { id, display_name: 'Ada Cole', health: 25, effective_max_health: 100 }
  const raid = {
    raid_id: 'raid',
    incoming: true,
    defender_vault_id: VAULT.id,
    target_name: 'Vault 88',
    status: 'RESOLVED',
    outcome: 'attacker',
    casualties: [guard.display_name],
    injured: [guard],
  }
  const treatments: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/use_stimpack')) treatments.push(request.url())
  })
  await mockApi(
    page,
    standardApi({
      extra: [
        { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
        { path: '/api/v1/vaults/vault-1', reply: json({ ...VAULT, vault_mode: 'standard' }) },
        { path: '/api/v1/vaults/vault-1/envoy/raids', reply: json([raid]) },
        {
          path: '/api/v1/map/vault/vault-1',
          reply: json({ locations: [], explored: EXPLORED_ALL }),
        },
        {
          path: `/api/v1/dwellers/${id}`,
          reply: json({
            ...guard,
            vault_id: VAULT.id,
            first_name: 'Ada',
            last_name: 'Cole',
            status: 'idle',
            age_group: 'adult',
            rarity: 'common',
            gender: 'female',
            level: 5,
            experience: 0,
            max_health: 100,
            radiation: 0,
            happiness: 85,
            stimpack: 1,
            is_dead: false,
          }),
        },
      ],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/vault-1/envoy?tab=raids')
  const care = page.getByRole('link', { name: /Ada Cole.*25\/100 HP/ })
  await expect(care).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('injuries.png'), fullPage: true })
  await care.click()
  await expect(page).toHaveURL(`/vault/vault-1/dwellers/${id}?from=raids`)
  await expect(page.getByRole('button', { name: 'Use Stimpack' })).toBeEnabled()
  expect(treatments).toEqual([])
})
