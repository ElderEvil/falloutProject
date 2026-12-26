import { expect, test } from '@playwright/test'
import { serveStatic } from './support/api'

for (const width of [390, 1280]) {
  test(`the barbershop seats a client without moving them at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const writes: string[] = []
    await serveStatic(page, {
      map: { room_images: 'room_images/FOS Barber 1.png' },
      fallback: 'dweller_images/base/FOS_Dw_Default_Human_Female.webp',
    })
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request()
      if (request.method() !== 'GET') writes.push(request.url())
      if (request.url().includes('/dwellers/vault/'))
        return route.fulfill({
          json: ['lucy', 'cooper', 'norm', 'maximus'].map((id) => ({
            id,
            first_name: id[0].toUpperCase() + id.slice(1),
            last_name: '',
            level: 5,
            age_group: id === 'norm' ? 'child' : 'adult',
            gender: 'female',
            status: id === 'maximus' ? 'exploring' : 'working',
            health: 100,
            max_health: 100,
            room_id: 'diner-1',
            thumbnail_url: '/static/dweller_images/base/FOS_Dw_Default_Human_Female.webp',
            is_default_portrait: true,
            visual_attributes: {
              race: id === 'cooper' ? 'ghoul' : 'human',
              skin_tone: 'Pale',
              hair_color: 'Brown',
            },
          })),
        })
      if (request.url().endsWith('/barbershop'))
        return route.fulfill({
          json: {
            room_id: 'barbershop-1',
            built: true,
            fee: 350,
            skin_fee: 200,
            hair_fee: 150,
            dye_surcharge: 150,
            vault_caps: 1000,
            skin_tones: ['Pale', 'Tan', 'Brown', 'Ebony'],
            hair_colors: ['brown', 'black', 'gray'],
          },
        })
      return route.fulfill({ json: {} })
    })
    await page.goto('/tests/e2e/fixtures/barbershop-room.html')
    const dialog = page.getByRole('dialog')
    const scene = dialog.getByRole('region', { name: 'Barbershop room preview' })
    const bar = dialog.locator('.room-management')
    await expect(scene.getByRole('group')).toHaveCount(1)
    const chair = scene.locator('[id$="-client"]')
    await expect(chair).toContainText('Add client')

    await bar.getByRole('button', { name: 'Choose a client' }).click()
    const picker = dialog.getByRole('region', { name: 'Choose client' })
    await expect(picker.getByRole('searchbox')).toBeFocused()
    await expect(picker.getByRole('button', { name: /Cooper|Norm|Maximus/ })).toHaveCount(0)
    await picker.getByRole('button', { name: /Lucy/ }).click()
    await expect(picker).toBeHidden()
    await expect(chair).toBeFocused()
    await expect(chair).toHaveAccessibleName('Open Lucy')

    await expect(bar.getByRole('button', { name: 'No changes to save' })).toBeDisabled()
    await dialog.locator('[data-value="Tan"]').click()
    await expect(bar.getByRole('button', { name: 'Save appearance (200 caps)' })).toBeInViewport({
      ratio: 1,
    })
    expect(
      await dialog.locator('.barbershop-panel').evaluate((el) => el.scrollWidth <= el.clientWidth)
    ).toBe(true)

    // A person opens their details; the small button at their feet chooses someone else.
    await scene.getByRole('button', { name: 'Choose client: Lucy' }).click()
    await expect(bar.getByRole('button', { name: /Save/ })).toHaveCount(0)
    await picker.getByRole('searchbox').press('Escape')
    await expect(picker).toBeHidden()
    await scene.getByRole('button', { name: 'Clear the chair: Lucy' }).click()
    await expect(chair).toContainText('Add client')
    expect(writes).toEqual([])
  })
}
