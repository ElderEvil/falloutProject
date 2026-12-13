import { expect, test } from '@playwright/test'
import { mockApi, json } from './support/api'
import { standardApi } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

const base = '/api/v1/vaults/vault-1/envoy'
for (const width of [360, 1280]) {
  test('find a friend and address a tape at ' + width + 'px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 780 })
    await seedSessionBeforeLoad(page)
    const signals = Array.from({ length: 24 }, (_, index) => ({
      vault_id: 'signal-' + index,
      number: 65 + index,
      owner_username: index === 23 ? 'Kat' : 'Radio' + index,
      status: 'CONTACT',
      standing: 5,
      distance: index + 1,
      can_hail: false,
      incoming_hail: false,
      trade_locked: true,
      upkeep_per_day: 0,
    }))
    await mockApi(
      page,
      standardApi({
        extra: [
          { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
          { path: base + '/signals', reply: json(signals) },
        ],
      }),
      { fallback: 'array' }
    )
    await page.goto('/vault/vault-1/envoy' + (width === 1280 ? '?vault=88' : ''))
    await expect(page.getByText('Kat', { exact: true })).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('roster.png') })
    const search = page.getByRole('searchbox', { name: 'Find a player' })
    await expect(search).toBeInViewport()
    if (width === 1280) await expect(search).toHaveValue('Vault 88')
    await search.fill('someone else')
    await expect(page.getByText('No matching signals')).toBeVisible()
    await search.fill('Vault 88')
    await expect(page.getByText('Kat', { exact: true })).toBeVisible()
    await search.fill(' kAt ')
    await expect(page.getByText('Radio0', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Send holotape' }).click()
    await expect(page.getByRole('combobox', { name: 'Recipient' })).toContainText('Kat')
    await expect(page.getByRole('button', { name: 'Record', exact: true })).toBeEnabled()
  })
}

test('two phones connect from empty rosters without an expedition', async ({
  page,
  browser,
}, testInfo) => {
  const friend = await browser.newPage({ viewport: { width: 360, height: 780 } })
  await page.setViewportSize({ width: 390, height: 800 })
  let issued = 0
  let status = 'NONE'
  const code = 'A01BBC320FAA'
  for (const client of [page, friend]) {
    const incoming = client === page
    const person = {
      vault_id: incoming ? 'kat' : 'other',
      number: incoming ? 88 : 42,
      owner_username: incoming ? 'Kat' : 'Ada',
    }
    const filing = () => ({
      filing_id: 'offer',
      from_vault_id: 'kat',
      to_vault_id: 'other',
      kind: 'HAIL',
      incoming,
      status,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 3600000).toISOString(),
    })
    await seedSessionBeforeLoad(client)
    await mockApi(
      client,
      standardApi({
        extra: [
          { path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) },
          { path: base + '/config', reply: json({ filing_ttl_hours: 48 }) },
          {
            path: base + '/radio-code',
            reply: () => json({ code: ++issued === 1 ? code : 'ABCDEF012345' }),
          },
          {
            path: base + '/find',
            reply: (r) =>
              r.request().postDataJSON().code === code
                ? json(person)
                : json({ detail: 'Code expired' }, 404),
          },
          {
            path: base + '/signals',
            reply: () =>
              json(
                status === 'NONE'
                  ? []
                  : [
                      {
                        ...person,
                        status: status === 'PENDING' ? 'UNMET' : 'CONTACT',
                        standing: 0,
                        can_hail: false,
                        incoming_hail: incoming && status === 'PENDING',
                        trade_locked: true,
                        upkeep_per_day: 0,
                      },
                    ]
              ),
          },
          { path: base + '/log', reply: () => json(status === 'NONE' ? [] : [filing()]) },
          {
            path: base + '/hail',
            reply: (r) => {
              expect(r.request().postDataJSON()).toEqual({
                target_vault_id: 'other',
                radio_code: code,
              })
              status = 'PENDING'
              return json(filing(), 201)
            },
          },
          {
            path: base + '/filings/offer/respond',
            reply: (route) => {
              expect(route.request().postDataJSON()).toEqual({ accept: true })
              status = 'ACCEPTED'
              return json(filing())
            },
          },
        ],
      }),
      { fallback: 'array' }
    )
    await client.goto('/vault/vault-1/envoy')
  }
  await page.getByText('My radio code').click()
  await expect(page.getByText('A01B BC32 0FAA')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('invite.png') })
  await page.getByRole('tab', { name: 'HOLOTAPES' }).click()
  await page.getByRole('tab', { name: 'SIGNALS' }).click()
  const share = page.getByText('My radio code')
  if ((await share.getAttribute('aria-expanded')) === 'false') await share.click()
  await expect(page.getByText('A01B BC32 0FAA')).toBeVisible()
  expect(issued).toBe(1)
  await friend.getByText('Enter code', { exact: true }).click()
  const input = friend.getByLabel('Friend’s radio code')
  await input.fill('FFFFFFFFFFFF')
  await friend.getByText('Find player', { exact: true }).click()
  await expect(friend.getByText('Code expired')).toBeVisible()
  await input.fill('a01b-bc32 0faa')
  await friend.getByText('Find player', { exact: true }).click()
  await expect(friend.getByRole('dialog')).toContainText('Ada')
  expect(status).toBe('NONE')
  await friend.getByRole('button', { name: 'TRANSMIT', exact: true }).click()
  await expect(friend.getByText('AWAITING REPLY')).toBeVisible()
  await page.getByText('Check for hails').click()
  await expect(page.getByRole('button', { name: 'ACCEPT', exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'ACCEPT', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Kat (Vault 88)')
  await page.getByRole('dialog').getByRole('button', { name: 'ACCEPT', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Send holotape' })).toBeVisible()
  await friend.getByText('Check for hails').click()
  await friend.getByRole('button', { name: 'Send holotape' }).click()
  await friend.screenshot({ path: testInfo.outputPath('recipient.png') })
  await expect(friend.getByRole('combobox', { name: 'Recipient' })).toContainText('Ada')
  await friend.close()
})

test('a map vault outside the relay offers a way to connect', async ({ page }) => {
  await seedSessionBeforeLoad(page)
  await mockApi(
    page,
    standardApi({
      extra: [{ path: '/api/v1/system/features', reply: json({ vault_diplomacy: true }) }],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/vault-1/envoy?vault=88')
  await expect(page.getByText(/Vault 88 is outside your radio contacts/)).toBeVisible()
  await page.getByRole('button', { name: 'Enter code' }).click()
  await expect(page.getByLabel('Friend’s radio code')).toBeVisible()
})
