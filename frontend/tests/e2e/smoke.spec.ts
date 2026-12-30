import { test, expect } from '@playwright/test'

test.describe('Smoke tests', () => {
  test('app loads and shows the landing page', async ({ page }) => {
    await page.goto('/')
    // The page should load without crashing — check for a key element
    // The landing page typically has a "Fallout Shelter" heading or login form
    await expect(page.locator('body')).toBeVisible()
    // Check that no JavaScript error overlay is present
    await expect(page.locator('#vite-error-overlay')).toHaveCount(0)
  })

  test('login page has email and password fields', async ({ page }) => {
    await page.goto('/login')
    // Check for email input — might be type="email" or name="email"
    const emailInput = page.locator(
      'input[type="email"], input[name="email"], input[placeholder*="email" i]'
    )
    const passwordInput = page.locator('input[type="password"]')

    await expect(emailInput.first()).toBeVisible({ timeout: 5000 })
    await expect(passwordInput.first()).toBeVisible({ timeout: 5000 })
  })
})

test('a stale lazy import offers one reload and lets the player keep edits', async ({ page }) => {
  await page.goto('/login')
  const email = page.locator('input[type="email"]').first()
  await email.fill('unfinished@example.com')
  await page.route('/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script type="module" src="/assets/index-new.js"></script>',
    })
  )
  const prompts: string[] = []
  page.on('dialog', async (dialog) => {
    await dialog.dismiss()
    prompts.push(dialog.message())
  })
  await page.evaluate(() => {
    window.dispatchEvent(new Event('vite:preloadError'))
    window.dispatchEvent(new Event('vite:preloadError'))
  })
  await expect.poll(() => prompts.length).toBe(1)
  // The concurrent pair only exercises the in-flight guard. Once dismissed,
  // a later error must not even start another check.
  const checkedAgain = await page.evaluate(() => {
    const original = window.fetch
    let called = false
    window.fetch = (...args) => {
      called = true
      return original(...args)
    }
    window.dispatchEvent(new Event('vite:preloadError'))
    window.fetch = original
    return called
  })
  expect(checkedAgain).toBe(false)
  expect(prompts).toHaveLength(1)
  await expect(email).toHaveValue('unfinished@example.com')
})
