import { expect, test } from '@playwright/test'
import { mockApi, json, staticFile } from './support/api'
import { standardApi, VAULT } from './support/data'
import { seedSessionBeforeLoad } from './support/session'

const host = '12345678-1234-4123-8123-123456789012'
const token = 'v'.repeat(43)
const vault = { ...VAULT, id: host }
const room = {
  name: 'Diner',
  tier: 1,
  coordinate_x: 7,
  coordinate_y: 0,
  size: 3,
  category: 'production',
  room_style: 'default',
  image_url: '/static/room_images/FOS Diner 1-1.png',
}
const rooms = [
  room,
  {
    ...room,
    name: 'Vault Door',
    size: 6,
    coordinate_x: 0,
    image_url: '/static/room_images/Vault Door Adv.png',
  },
  {
    ...room,
    name: 'Elevator',
    size: 1,
    coordinate_x: 6,
    image_url: '/static/room_images/FOS Elevator icon.png',
  },
  {
    ...room,
    name: 'Armory',
    size: 6,
    coordinate_x: 0,
    coordinate_y: 1,
    image_url: '/static/room_images/FOS Armory 1-2.png',
  },
]

test('invite a visitor, tour a read-only vault and close access', async ({
  page,
  context,
}, testInfo) => {
  await seedSessionBeforeLoad(page)
  let active = false
  await mockApi(
    page,
    standardApi({
      vaults: [vault],
      extra: [
        { prefix: '/api/v1/petition/vault/', reply: json({ cases: [] }) },
        { path: '/api/v1/rooms/grid-config/', reply: json(null) },
        { path: `/api/v1/vaults/${host}`, reply: json(vault) },
        {
          suffix: '/guest-pass',
          reply: (route) => {
            active = route.request().method() === 'POST'
            return active ? json({ token }) : { status: 204 }
          },
        },
      ],
    }),
    { fallback: 'array' }
  )
  await page.goto('/vault/' + host)
  await page.getByRole('button', { name: /^User menu for/ }).click()
  await page.getByRole('menuitem', { name: 'Invite visitor' }).click()
  await page.getByRole('button', { name: 'Create link' }).click()
  const code = page.getByRole('dialog').locator('code')
  await expect(code).toContainText('/visit/' + host + '#' + token)
  const guest = await context.newPage()
  await guest.setViewportSize({ width: 390, height: 850 })
  await seedSessionBeforeLoad(guest)
  await mockApi(
    guest,
    standardApi({
      extra: [
        {
          path: `/api/v1/vaults/${host}/visit`,
          method: 'POST',
          reply: (route) => {
            expect(route.request().postDataJSON()).toEqual({ token })
            return active
              ? json({ number: 42, rooms })
              : json({ detail: 'Guest pass expired' }, 404)
          },
        },
      ],
    }),
    { fallback: 'array' }
  )
  await guest.route('**/static/room_images/*', (route) =>
    route.fulfill({
      path: staticFile(decodeURIComponent(new URL(route.request().url()).pathname.slice(8))),
    })
  )
  await guest.goto(await code.innerText())
  await expect(guest.getByRole('heading', { name: 'Vault Door' })).toBeVisible()
  await guest.getByRole('button', { name: /Diner, floor 1/ }).click()
  await expect(guest.getByRole('heading', { name: 'Diner' })).toBeVisible()
  await expect(guest.getByRole('button', { name: 'Invite visitor' })).toHaveCount(0)
  await expect
    .poll(() => guest.getByAltText('Diner').evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0)
  await guest.screenshot({ path: testInfo.outputPath('tour.png') })
  expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await guest.getByRole('button', { name: 'Next room' }).click()
  await expect(guest.getByRole('heading', { name: 'Armory' })).toBeVisible()
  await guest.setViewportSize({ width: 1440, height: 900 })
  await guest.getByRole('button', { name: 'Previous room' }).click()
  await expect(guest.getByRole('heading', { name: 'Diner' })).toBeVisible()
  await page.getByRole('button', { name: 'Close guest access' }).click()
  await expect(code).toHaveCount(0)
  await guest.reload()
  await expect(guest.getByText('Guest pass expired', { exact: true })).toBeVisible()
})
