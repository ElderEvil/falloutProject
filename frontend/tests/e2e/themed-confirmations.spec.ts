import { expect, test } from '@playwright/test'
import { collectNativeDialogs } from './support/telemetry'

for (const [theme, color] of [
  ['fo4', 'rgb(0, 255, 0)'],
  ['fo3', 'rgb(0, 255, 159)'],
  ['fnv', 'rgb(255, 183, 0)'],
]) {
  test(`confirmations use the ${theme} palette and require approval`, async ({ page }) => {
    const nativeDialogs = collectNativeDialogs(page)
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    let mutations = 0
    await page.route('**/api/v1/**', async (route) => {
      const url = route.request().url()
      // Room mutations refresh the roster before the relationship prompt opens.
      if (url.includes('/dwellers/vault/vault-1/'))
        return route.fulfill({
          json: [
            { id: 'd1', first_name: 'Alice', last_name: 'Smith', level: 3 },
            { id: 'd2', first_name: 'Bob', last_name: 'Jones', level: 2 },
          ],
        })
      if (url.endsWith('/relationships/vault/vault-1'))
        return route.fulfill({
          json: [
            {
              id: 'r1',
              dweller_1_id: 'd1',
              dweller_2_id: 'd2',
              relationship_type: 'partner',
              affinity: 80,
            },
          ],
        })
      if (route.request().method() !== 'GET') {
        mutations++
        return route.fulfill({ json: [] })
      }
      if (url.endsWith('/vaults/vault-1'))
        return route.fulfill({ json: { id: 'vault-1', number: 1 } })
      return route.fulfill({ json: [] })
    })
    await page.goto(`/tests/e2e/fixtures/themed-confirmations.html?theme=${theme}`)
    const dialog = page.getByRole('dialog')
    for (const [request, title, approve] of [
      ['Destroy test room', 'Destroy Living Room?', 'Destroy room'],
      ['Split room', 'Split Living Room?', 'Split room'],
      ['Break Up', 'End relationship?', 'End relationship'],
    ]) {
      if (request === 'Break Up') await page.getByText('Bond details', { exact: true }).click()
      const before = mutations
      await page.getByRole('button', { name: request, exact: true }).click()
      await expect(dialog).toHaveAccessibleName(title)
      await expect(dialog.getByRole('heading')).toHaveCSS('color', color)
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(dialog).toBeHidden()
      expect(mutations).toBe(before)
      await page.getByRole('button', { name: request, exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      expect(mutations).toBe(before)
      await page.getByRole('button', { name: request, exact: true }).click()
      await dialog.getByRole('button', { name: approve, exact: true }).click()
      await expect.poll(() => mutations).toBe(before + 1)
    }
    expect(nativeDialogs).toEqual([])
    expect(pageErrors).toEqual([])
  })
}

for (const [theme, color] of [
  ['fo4', 'rgb(0, 255, 0)'],
  ['fo3', 'rgb(0, 255, 159)'],
  ['fnv', 'rgb(255, 183, 0)'],
]) {
  for (const [flow, request, title, approve, expected] of [
    ['vault', 'Delete Vault', 'Delete vault?', 'Delete vault', 1],
    ['craft', 'Cancel', 'Cancel Pipe pistol?', 'Cancel crafting', 1],
    ['unassign', 'Unassign All', 'Unassign dwellers?', 'Unassign all', 2],
  ] as const) {
    test(`${flow} confirmation uses ${theme} and keeps cancellation safe`, async ({ page }) => {
      let mutations = 0
      const nativeDialogs = collectNativeDialogs(page)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const vault = {
        id: 'vault-1',
        number: 101,
        bottle_caps: 1000,
        happiness: 75,
        power: 50,
        power_max: 100,
        food: 50,
        food_max: 100,
        water: 50,
        water_max: 100,
        dweller_count: 2,
        room_count: 1,
        updated_at: new Date().toISOString(),
      }
      const order = {
        id: 'order-1',
        room_id: 'room-1',
        item_name: 'Pipe pistol',
        item_type: 'weapon',
        rarity: 'common',
        status: 'active',
        progress: 0,
        started_at: new Date().toISOString(),
        estimated_completion_at: new Date(Date.now() + 60_000).toISOString(),
        junk_spent: 3,
        caps_spent: 0,
        required_stat: 'agility',
        ability_sum_at_start: 0,
      }
      await page.route('**/api/v1/**', async (route) => {
        const url = route.request().url()
        if (route.request().method() !== 'GET') {
          mutations++
          if (flow === 'unassign')
            return route.fulfill({
              json: {
                id: url.split('/').at(-1),
                first_name: 'Dweller',
                last_name: '',
                room_id: null,
                level: 1,
                status: 'idle',
              },
            })
          return route.fulfill({ json: { ...order, status: 'cancelled' } })
        }
        if (url.includes('/vaults/'))
          return route.fulfill({
            json: new URL(url).pathname.endsWith('/vaults/my') ? [vault] : vault,
          })
        if (url.includes('/recipes/')) return route.fulfill({ json: { recipes: [] } })
        if (url.endsWith('/orders')) return route.fulfill({ json: { orders: [order] } })
        if (url.includes('/game/balance'))
          return route.fulfill({
            json: { resource: { base_production_rate: 0.0003, tier_1_multiplier: 1 } },
          })
        return route.fulfill({ json: [] })
      })
      await page.goto(`/tests/e2e/fixtures/themed-confirmations.html?theme=${theme}&flow=${flow}`)
      if (flow === 'vault') await page.locator('li').first().click()
      const ask = async () => {
        if (flow === 'unassign')
          await page.getByRole('button', { name: 'More room actions' }).click()
        await page
          .getByRole(flow === 'unassign' ? 'menuitem' : 'button', { name: request, exact: true })
          .click()
      }
      await ask()
      const dialog = page.getByRole('dialog', { name: title, exact: true })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading')).toHaveCSS('color', color)
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(dialog).toBeHidden()
      expect(mutations).toBe(0)
      await ask()
      await dialog.getByRole('button', { name: approve, exact: true }).click()
      await expect.poll(() => mutations).toBe(expected)
      expect(nativeDialogs).toEqual([])
      expect(errors).toEqual([])
    })
  }
}

test('short landscape confirmations keep a touch-sized close control and distinct destructive action', async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 320 })
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: [] }))
  await page.goto('/tests/e2e/fixtures/themed-confirmations.html')
  await page.getByRole('button', { name: 'Destroy test room' }).click()
  const dialog = page.getByRole('dialog')
  const close = dialog.getByRole('button', { name: 'Close', exact: true })
  await expect(close).toHaveCSS('height', '44px')
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  const destroy = dialog.getByRole('button', { name: 'Destroy room' })
  expect(await cancel.evaluate((el) => el.offsetWidth)).toBe(
    await destroy.evaluate((el) => el.offsetWidth)
  )
  await expect(dialog.getByRole('heading')).not.toHaveCSS('text-shadow', 'none')
  await expect(destroy).toHaveAttribute('data-variant', 'destructive')
  await expect(cancel).toBeFocused()
  expect(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  await page.setViewportSize({ width: 320, height: 568 })
  const footer = dialog.locator('[data-slot="dialog-footer"]')
  expect(await footer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('landscape production rooms keep every control in reach while picking a worker', async ({
  page,
}) => {
  await page.setViewportSize({ width: 919, height: 411 })
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      json: route.request().url().includes('/game/balance')
        ? { resource: { base_production_rate: 0.0003, tier_1_multiplier: 1 } }
        : [],
    })
  )
  await page.goto('/tests/e2e/fixtures/themed-confirmations.html?flow=power')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Staffing 50%')).toBeVisible()
  const rush = dialog.getByRole('button', { name: 'Rush Production' })
  const upgrade = dialog.getByRole('button', { name: /Upgrade to Tier/ })
  for (const action of [rush, upgrade]) await expect(action).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('button', { name: 'More room actions' }).click()
  await expect(dialog.getByRole('menuitem', { name: 'Destroy Room' })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Assign worker', exact: true }).first().click()
  await expect(dialog.getByText('Choose a worker')).toBeVisible()
  await expect(dialog.locator('.dweller-picker')).toBeInViewport({ ratio: 1 })
  const picker = (await dialog.locator('.dweller-picker').boundingBox())!
  const bar = (await dialog.locator('.room-management').boundingBox())!
  expect(picker.y + picker.height).toBeLessThanOrEqual(bar.y)
  await expect(rush).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('button', { name: 'Close picker' }).click()
  await expect(rush).toBeVisible()
})
