import { expect, test } from '@playwright/test'
import { json, mockApi } from './support/api'

const effect = (gain: boolean, rising: boolean, text: string, amount: string) => ({
  gain,
  rising,
  text,
  amount,
})
const options = (race: string | null) => [
  {
    key: 'double_shifts',
    label: 'Double shifts',
    for_anyone: true,
    effects: [
      effect(true, true, 'Make more supplies', '+10%'),
      effect(false, false, 'Happiness falls', '-8'),
    ],
    locked_reason: race ? null : 'Appoint an Overseer first',
  },
  {
    key: 'old_world_rationing',
    label: 'Old World rationing',
    for_anyone: false,
    effects: [
      effect(true, false, 'Use less food and water', '-15%'),
      effect(false, false, 'Happiness falls a little', '-5'),
    ],
    locked_reason: race === 'Ghoul' ? null : 'Needs a ghoul Overseer',
  },
]

test('a first Overseer is appointed, gives an order and settles a complaint', async ({ page }) => {
  let seated = false
  let active: string | null = null
  let settled = false
  const board = () => ({
    capacity: seated ? 2 : 1,
    grace_ticks: 3,
    souring_decays_affinity: true,
    overseer: seated ? { dweller_id: 'nora', name: 'Nora Vance', authority: 9 } : null,
    cases: settled
      ? []
      : [
          {
            relationship_id: 'rel-1',
            requester_id: 'ada',
            subject_id: 'sol',
            tier: 'rivalry',
            quote: "Ada can't work beside Sol any longer.",
            neglected_ticks: 0,
            options: [
              {
                key: 'separate',
                label: 'Separate them',
                detail: 'One of them leaves the room and needs a new job.',
                cost_caps: 0,
              },
              {
                key: 'reconcile',
                label: 'Help them get along',
                detail: 'They stay together and get along better.',
                cost_caps: 50,
              },
            ],
          },
        ],
    orders: {
      active_key: active,
      next_order_at: active ? new Date(Date.now() + 86_000_000).toISOString() : null,
      paused: false,
      options: options(seated ? 'Ghoul' : null),
    },
  })
  const candidate = (dweller_id: string, name: string, race: string, order_keys: string[]) => ({
    dweller_id,
    name,
    race,
    order_keys,
    capacity: order_keys.length + 1,
  })
  await mockApi(
    page,
    [
      { path: '/api/v1/petition/vault/vault-1', reply: () => json(board()) },
      {
        path: '/api/v1/petition/vault/vault-1/rule',
        method: 'POST',
        reply: () => {
          settled = true
          return json({
            option_key: 'separate',
            caps_spent: 0,
            affinity: -40,
            relationship_type: 'acquaintance',
          })
        },
      },
      {
        path: '/api/v1/overseer/vault/vault-1/candidates',
        reply: json([
          candidate('nora', 'Nora Vance', 'Ghoul', ['old_world_rationing']),
          candidate('sol', 'Sol Park', 'Human', []),
        ]),
      },
      {
        path: '/api/v1/overseer/vault/vault-1',
        method: 'POST',
        reply: () => {
          seated = true
          return json({ dweller_id: 'nora', name: 'Nora Vance', authority: 9 })
        },
      },
      {
        path: '/api/v1/overseer/vault/vault-1/order',
        method: 'POST',
        reply: (route) => {
          active = route.request().postDataJSON().order_key
          return json(board().orders)
        },
      },
    ],
    { fallback: 'array' }
  )
  await page.goto('/tests/e2e/fixtures/overseer-orders.html')
  const button = (name: string | RegExp) => page.getByRole('button', { name })

  await expect(page.getByText('Who should lead the vault?')).toBeVisible()
  await expect(page.getByRole('tab', { selected: true })).toBeFocused()
  await button('Choose an Overseer').click()
  await expect(page.getByRole('heading', { name: 'Choose an Overseer' })).toBeFocused()

  // Escape leaves the review, not the window, and returns to the same search and card.
  await page.getByLabel('Find a dweller').fill('nora')
  await button('Choose Nora Vance').press('Enter')
  await expect(page.getByRole('heading', { name: 'Appoint Nora Vance?' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button('Choose Nora Vance')).toBeFocused()
  await expect(page.getByLabel('Find a dweller')).toHaveValue('nora')

  await button('Choose Nora Vance').click()
  await expect(page.getByText(/Nora adds Old World rationing/)).toBeVisible()
  await button('Appoint Nora').click()

  await expect(button(/^Review /)).toHaveCount(2)
  await expect(page.getByText('Nora Vance', { exact: true })).toBeVisible()
  await button('Review Old World rationing').click()
  await button('Give order').click()
  await expect(page.getByText('In force')).toBeVisible()
  await expect(page.getByText(/^23h \d+m left$/)).toBeVisible()

  await page.getByRole('tab', { name: 'Complaints (1)' }).click()
  await button(/^Review Separate them/).click()
  await button('Move Sol').click()
  await expect(page.getByText('No complaints right now.')).toBeVisible()
})
