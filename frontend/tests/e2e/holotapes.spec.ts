import { expect, test } from '@playwright/test'
import { mockApi, json } from './support/api'
import { standardApi } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

test.use({
  viewport: { width: 390, height: 844 },
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
})

test('record, preview, retry and reply over an open line', async ({ page }) => {
  await seedSessionBeforeLoad(page)
  const base = '/api/v1/vaults/vault-1/envoy'
  const path = base + '/holotapes'
  const contact = {
    vault_id: 'other',
    number: 88,
    owner_username: 'Kat',
    status: 'CONTACT',
    standing: 5,
    distance: 2,
    can_hail: false,
    incoming_hail: false,
    trade_locked: true,
    upkeep_per_day: 0,
  }
  const posts: { target_vault_id: string; pcm: string }[] = []
  await mockApi(
    page,
    standardApi({
      extra: [
        { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
        {
          path: base + '/signals',
          reply: json([contact, { ...contact, vault_id: 'enemy', number: 89, status: 'WAR' }]),
        },
        {
          path,
          method: 'POST',
          reply: (route) => {
            posts.push(route.request().postDataJSON())
            return posts.length === 1 ? json({ detail: 'Inbox full' }, 409) : { status: 204 }
          },
        },
        {
          path,
          method: 'GET',
          reply: () =>
            json(
              posts.length === 2
                ? [
                    {
                      id: 'incoming',
                      sender: 'Kat',
                      from_vault_id: 'other',
                      from_number: 88,
                      recorded_at: new Date().toISOString(),
                      pcm: posts[1]!.pcm,
                    },
                  ]
                : []
            ),
        },
        { path: path + '/incoming', method: 'DELETE', reply: { status: 204 } },
      ],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/vault-1/envoy')
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const tab = (name: string) => page.getByRole('tab', { name })
  await tab('HOLOTAPES').click()
  await page.getByRole('combobox', { name: 'Recipient' }).click()
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.getByRole('option').click()
  await button('Record').click()
  await button(/Stop recording .* 2 /).click()
  await button('Damaged tape').click()
  await button(/^Play/).click()
  await button(/^Stop ·/).click()
  expect(posts).toHaveLength(0)
  await button('Send to Vault 88').click()
  await expect(page.getByText('Inbox full', { exact: true })).toBeVisible()
  await button('Send to Vault 88').click()
  await expect(page.getByText('Holotape sent to Vault 88.')).toBeVisible()
  expect(posts[0]).toEqual(posts[1])
  expect(posts[0]!.target_vault_id).toBe('other')
  expect(Buffer.from(posts[0]!.pcm, 'base64').length).toBeGreaterThan(12000)
  await tab('SIGNALS').click()
  await tab('HOLOTAPES').click()
  await button('Reply').click()
  await expect(button('Record')).toBeEnabled()
  await button(/^Play/).click()
  await button(/^Stop ·/).click()
  await button('Erase').click()
  await button('Confirm erase').click()
  await expect(page.getByText('No holotapes on file.')).toBeVisible()
})
