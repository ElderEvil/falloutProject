import { expect, test } from '@playwright/test'
import { staticFile } from './support/api'

test.beforeEach(async ({ page }) => {
  await page.route('**/static/**', (route) =>
    route.fulfill({
      path: staticFile(new URL(route.request().url()).pathname.replace('/static/', '')),
    })
  )
  await page.route('**/api/v1/**', (route) => {
    const url = route.request().url()
    if (url.includes('/incidents/') && url.endsWith('/team')) {
      return route.fulfill({ json: [] })
    }
    return route.fulfill({ json: {} })
  })
})

for (const [width, height] of [
  [1280, 720],
  [1280, 900],
  [390, 844],
] as const) {
  test(`incident detail keeps the fight inside the modal at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/tests/e2e/fixtures/incident-detail.html?responders=4&helpers=3')

    const scene = page.getByRole('region', { name: 'Incident live status' })
    await expect(scene).toBeVisible()
    await expect(page.getByRole('button', { name: 'Suggest squad' })).toBeVisible()
    const body = page.locator('#modal-body')
    const metrics = await body.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }))
    const verticalOverflow = metrics.scrollHeight - metrics.clientHeight
    expect(verticalOverflow).toBeLessThanOrEqual(height >= 900 ? 1 : 100)
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)

    // Square animation canvases extend beyond the body. Check the actual layout slots.
    const row = scene.locator('.responder-row')
    const lane = (await row.boundingBox())!
    for (const slot of await row.locator('.incident-responder').all()) {
      const bounds = (await slot.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(lane.x - 1)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(lane.x + lane.width + 1)
    }

    const sceneBox = (await scene.boundingBox())!
    const logSummary = page.getByText(/Battle log · \d+ entries/)
    await expect(logSummary).toBeVisible()
    await expect(page.getByLabel('Battle journal')).not.toHaveAttribute('open', '')
    const summaryBox = (await logSummary.boundingBox())!
    expect(summaryBox.y).toBeGreaterThanOrEqual(sceneBox.y + sceneBox.height - 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('treats the clicked defender and issues missing RadAway before use', async ({ page }) => {
  const id = '00000000-0000-4000-8000-000000000002'
  const requests: string[] = []
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'POST') requests.push(path)
    if (path.endsWith('/team')) return route.fulfill({ json: [] })
    if (path.endsWith('/medical/transfer'))
      expect(route.request().postDataJSON()).toEqual({ dweller_id: id, stimpaks: 0, radaways: 1 })
    if (path.endsWith('/' + id))
      return route.fulfill({
        json: { id, room_id: 'vault-door', radaway: 0, radiation: 55, max_health: 100, health: 45 },
      })
    return route.fulfill({ json: path.includes('dwellers') ? [] : {} })
  })
  await page.goto('/tests/e2e/fixtures/incident-detail.html?triage&responders=4')
  await page.getByRole('button', { name: /Use Stimpak.*Preston/ }).click()
  await expect.poll(() => requests.length).toBe(1)
  await page.getByRole('button', { name: /Use RadAway.*Jericho/ }).click()
  await expect
    .poll(() => requests)
    .toEqual([
      '/api/v1/dwellers/dweller-0/use_stimpack',
      '/api/v1/storage/vault/vault-1/medical/transfer',
      `/api/v1/dwellers/${id}/use_radaway`,
    ])
})

for (const [width, height, type] of [
  [919, 411, 'raider_attack'],
  [1440, 900, 'raider_attack'],
  [919, 411, 'fire'],
] as const) {
  test(`pets and care fit the ${type} scene at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto(
      `/tests/e2e/fixtures/incident-detail.html?triage&responders=6&helpers=3&type=${type}`
    )
    const scene = page.getByRole('region', { name: 'Incident live status' })
    await expect(scene.getByRole('button', { name: /Use Stimpak.*Preston/ })).toBeInViewport({
      ratio: 1,
    })
    for (const species of ['dog', 'macaw', 'cat', 'drone']) {
      const pet = scene.locator(`.combat-pet[data-species="${species}"]`)
      await expect(pet).toBeInViewport({ ratio: 1 })
      const box = (await pet.boundingBox())!
      const owner = (await pet.locator('..').boundingBox())!
      const floor = (await scene.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(floor.x)
      expect(owner.y + owner.height).toBeLessThanOrEqual(floor.y + floor.height - 40)
      const lift = owner.y + owner.height - box.y - box.height
      if (['macaw', 'drone'].includes(species)) expect(lift).toBeGreaterThan(owner.height * 0.35)
      else expect(Math.abs(lift)).toBeLessThan(1)
      expect(box.x + box.width / 2).toBeLessThan(owner.x + owner.width / 4)
    }
    await expect(scene).toBeInViewport({ ratio: 1 })
  })
}

test('CX404 keeps the live arena scale and floor line in a full incident squad', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  async function dogScale(fixture: string, frame: string) {
    await page.goto('/tests/e2e/fixtures/' + fixture)
    const dog = page.locator('canvas[data-pet="dog"]')
    await expect(dog).toBeVisible()
    const pet = (await dog.boundingBox())!
    const owner = (await page.locator(frame).filter({ has: dog }).boundingBox())!
    expect(pet.y + pet.height).toBeCloseTo(owner.y + owner.height, 0)
    return pet.height / owner.height
  }
  const arena = await dogScale('arena-ring.html?mode=duel&live&pets', '[data-arena-actor]')
  const incident = await dogScale('incident-detail.html?triage&responders=6', '.incident-actor')
  expect(incident).toBeCloseTo(arena, 3)
})
