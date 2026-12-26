import { test, expect } from '@playwright/test'

for (const theme of ['fo4', 'fo3', 'fnv']) {
  test(`upgrade cost fits a narrow button and follows the ${theme} theme`, async ({ page }) => {
    await page.goto(`/tests/e2e/fixtures/room-actions.html?theme=${theme}`)
    const button = page.getByRole('button', { name: 'Upgrade to Tier 3 180000 caps' })
    await expect(button).toBeVisible()
    const fits = await button.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return (
        Array.from(element.querySelectorAll('span')).every((child) => {
          const rect = child.getBoundingClientRect()
          return (
            rect.left >= bounds.left && rect.right <= bounds.right && rect.bottom <= bounds.bottom
          )
        }) && element.scrollWidth <= element.clientWidth
      )
    })
    expect(fits).toBe(true)
    const primary = await button.evaluate((element) => getComputedStyle(element).color)
    await expect(button.locator('.cost-badge')).toHaveCSS('color', primary)
    await button.click()
    await expect(page.locator('output')).toHaveText('Upgrade requested')
    await expect(button).toBeDisabled()
  })
}

test('rare actions wait in a menu that Escape closes', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/room-actions.html?remodel=1')
  await page.locator('#app').evaluate((el) => {
    el.style.width = '600px'
    el.style.marginTop = '300px'
  })
  const split = page.getByRole('menuitem', { name: /Split into/ })
  const more = page.getByRole('button', { name: 'More room actions' })
  await expect(split).toBeHidden()
  await more.click()
  for (const name of [/Unassign All/, /Split into/, /Destroy Room/])
    await expect(page.getByRole('menuitem', { name })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(split).toBeHidden()
  await expect(more).toBeFocused()
})
