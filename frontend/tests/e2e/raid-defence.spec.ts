import { expect, test } from '@playwright/test'
import { json, mockApi } from './support/api'
import { standardApi } from './support/data'
import { seedSessionBeforeLoad } from './support/session'
import { collectErrors } from './support/telemetry'

test('an unguarded vault can check its defence from the raid log', async ({ page }) => {
  const errors = collectErrors(page)
  await seedSessionBeforeLoad(page)
  await mockApi(
    page,
    standardApi({
      extra: [{ path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) }],
    }),
    { fallback: 'array' }
  )

  await page.goto('/vault/vault-1/envoy')
  await page.getByRole('tab', { name: /Raids/i }).click()
  await expect(page.getByRole('region', { name: 'VAULT DEFENCE' })).toContainText(
    'Assign an adult dweller to the Vault Door'
  )
  expect(errors.real).toEqual([])
})
