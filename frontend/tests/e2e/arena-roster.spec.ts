import { test, expect } from '@playwright/test'

for (const width of [1280, 390]) {
  test(`selects dwellers locally and locks management during combat at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const names = ['Lucy MacLean', 'Maximus', 'Cooper Howard']
    const candidates = names.map((name, i) => ({
      id: `dweller-${i}`,
      name,
      level: i + 3,
      pet: i === 2 ? { name: 'CX404', image_url: '/static/pet_images/FOS CX404.png' } : null,
      health: 80 - i * 30,
      max_health: 100,
      room_id: i === 2 ? 'arena-1' : null,
      room_name: i === 2 ? 'Arena' : null,
    }))
    let fighterA: string | null = null
    let fighterB: string | null = null
    let fighting = false
    let finished = false
    const mutations: string[] = []
    await page.route('**/static/**', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200"><rect width="100" height="200" fill="#2f6f4f"/></svg>',
      })
    )
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request()
      if (request.method() === 'POST') mutations.push(request.url())
      if (request.url().endsWith('/start')) {
        const body = request.postDataJSON()
        fighterA = body.fighter_a_id
        fighterB = body.fighter_b_id
        fighting = true
        return route.fulfill({ json: { started: true } })
      }
      if (request.url().endsWith('/state')) {
        const fighter = (id: string | null) =>
          candidates
            .filter((entry) => entry.id === id)
            .map((entry) => ({ ...entry, power: 10, is_creature: false, is_robot: false }))
        return route.fulfill({
          json: {
            rooms: [
              {
                room_id: 'arena-1',
                room_name: 'Arena',
                tier: 3,
                mode: 'duel',
                next_attack_team: 'A',
                available_modes: ['duel', 'brawl', 'hunt'],
                fighter_a_id: fighterA,
                fighter_b_id: fighterB,
                fighters: [...fighter(fighterA), ...fighter(fighterB)],
                team_a: fighter(fighterA),
                team_b: fighter(fighterB),
                roster: candidates.filter((entry) => entry.room_id === 'arena-1' || fighting),
                candidates,
                fight_ready: !!fighterA && !!fighterB,
                can_start: !!fighterA && !!fighterB && !fighting,
                fight_started: fighting,
                match_done: finished,
                countdown_remaining: fighting && !finished ? 5 : 0,
                winner_name: finished ? names[0] : null,
                events: finished
                  ? [
                      {
                        id: 'finish',
                        kind: 'finish',
                        actor_id: fighterA,
                        round_seq: 1,
                        message: 'Lucy wins',
                      },
                    ]
                  : [],
              },
            ],
          },
        })
      }
      if (request.url().endsWith('/creatures')) return route.fulfill({ json: [] })
      return route.fulfill({ json: {} })
    })
    await page.goto('/tests/e2e/fixtures/arena-room.html')
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('.arena-room-detail [aria-label="Arena preview"]')).toBeVisible()
    const modes = dialog.getByRole('navigation', { name: 'Match mode' })
    await expect(modes).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('assigned-arena.png'), fullPage: true })
    const bench = dialog.locator('details[aria-label="Arena bench"]')
    await expect(
      dialog
        .getByRole('button', { name: 'Open Cooper Howard', exact: true })
        .getByRole('img', { name: 'Cooper Howard' })
    ).toBeVisible()
    await expect(dialog.locator('.combat-pet canvas[data-pet="dog"]')).toBeVisible()
    await expect(bench).toHaveCount(0)
    for (const [side, name] of [
      ['A', names[0]],
      ['B', names[1]],
    ]) {
      await dialog
        .getByRole('button', {
          name: side === 'A' ? 'Change Cooper Howard' : 'Select fighter 1 for Team B',
          exact: true,
        })
        .click()
      const picker = dialog.getByRole('region', { name: 'Choose fighter' })
      await expect(picker.getByRole('searchbox')).toBeFocused()
      if (side === 'A')
        await expect(
          picker
            .getByRole('button')
            .filter({ hasText: /In Arena|Available/ })
            .first()
        ).toContainText('Cooper')
      await picker.getByRole('searchbox').fill(name)
      await picker.getByRole('button', { name: new RegExp(name) }).click()
    }
    await bench.locator('summary').click()
    await expect(bench.getByRole('progressbar', { name: 'Cooper Howard health' })).toHaveAttribute(
      'aria-valuenow',
      '20'
    )
    await bench.screenshot({ path: testInfo.outputPath('arena-bench.png') })
    expect(mutations).toHaveLength(0)
    await expect(dialog.getByRole('button', { name: 'Start fight', exact: true })).toBeEnabled()
    await expect(bench.getByText('Lucy MacLean', { exact: true })).toHaveCount(0)
    await expect(bench.getByText('Cooper Howard', { exact: true })).toHaveCount(1)
    await page.screenshot({ path: testInfo.outputPath('ready-arena.png'), fullPage: true })
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true
    )
    await dialog.getByRole('button', { name: 'Start fight', exact: true }).click()
    await expect(dialog.getByRole('region', { name: 'Arena ring' })).toBeVisible()
    await expect(modes).toBeHidden()
    expect(mutations).toHaveLength(1)
    expect(mutations[0]).toMatch(/\/start$/)
    const management = dialog.locator('.room-management')
    await management.getByRole('button', { name: 'More room actions' }).click()
    await expect(management.getByRole('menuitem', { name: 'Destroy Room' })).toBeDisabled()
    await management.getByRole('button', { name: 'More room actions' }).click()
    await expect(dialog.getByRole('button', { name: 'Stop fight' })).toBeInViewport()
    finished = true
    await management.getByRole('button', { name: 'More room actions' }).click()
    await expect(management.getByRole('menuitem', { name: 'Unassign All' })).toBeEnabled()
    await expect(management.getByRole('menuitem', { name: 'Destroy Room' })).toBeEnabled()
    await expect(
      dialog.locator('[data-arena-actor="dweller-0"] [data-outcome="victory"]')
    ).toBeVisible()
    await expect(
      dialog.locator('[data-arena-actor="dweller-1"] [data-outcome="defeat"]')
    ).toBeVisible()
    await expect(dialog.getByRole('button', { name: /change fighters/i })).toBeInViewport()
  })
}

test('a queued area skill reports both targets without a second tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const requests: unknown[] = []
  let stage: 'setup' | 'ready' | 'queued' | 'impact' = 'setup'
  const targets = ['Sarah Lyons of the Brotherhood', 'Maximus Decimus Meridius'].map(
    (target_id) => ({
      target_id,
      damage: 12,
      health_before: 80,
      health_after: 68,
    })
  )
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    if (request.url().endsWith('/start')) {
      stage = 'ready'
      return route.fulfill({ json: { started: true } })
    }
    if (request.url().endsWith('/skill')) {
      requests.push(request.postDataJSON())
      stage = 'queued'
      return route.fulfill({ json: {} })
    }
    if (!request.url().endsWith('/state')) return route.fulfill({ json: [] })
    const fighter = (id: string) => ({
      id,
      name: id === 'Lucy' ? 'Lucy MacLean the Unbreakable' : id,
      health: stage === 'impact' && targets.some((t) => t.target_id === id) ? 68 : 80,
      max_health: 100,
      level: 5,
      is_creature: false,
      is_robot: false,
      active_skill:
        id === 'Lucy'
          ? {
              name: 'Barrage',
              icon: 'heavy-automatic',
              description: 'Hit both opponents',
              charge: stage === 'ready' ? 100 : 0,
              queued: stage === 'queued',
            }
          : null,
    })
    const action = {
      actor_id: 'Lucy',
      effect: 'burst',
      skill: 'Barrage',
      skill_icon: 'heavy-automatic',
      targets,
    }
    return route.fulfill({
      json: {
        rooms: [
          {
            room_id: 'arena-1',
            mode: 'brawl',
            team_a: ['Lucy', 'Cooper'].map(fighter),
            team_b: targets.map((t) => fighter(t.target_id)),
            candidates: ['Lucy', 'Cooper', ...targets.map((t) => t.target_id)].map(fighter),
            roster: [],
            available_modes: ['duel', 'brawl', 'training', 'hunt'],
            fight_started: stage !== 'setup',
            match_done: false,
            countdown_remaining: 0,
            next_attack_team: 'B',
            events:
              stage === 'impact'
                ? [
                    {
                      id: 'hit-1',
                      round_seq: 1,
                      kind: 'skill',
                      message: 'Lucy uses Barrage on Sarah for 12',
                      action,
                    },
                  ]
                : [],
          },
        ],
      },
    })
  })
  await page.goto('/tests/e2e/fixtures/arena-room.html')
  const start = page.getByRole('button', { name: 'Start fight', exact: true })
  await expect(start).toBeInViewport({ ratio: 1 })
  const transfers = page
    .locator('.arena-preview-shell details')
    .filter({ hasText: 'will move to the Arena' })
  await transfers.locator('summary').click()
  await expect(transfers).toContainText('Lucy MacLean the Unbreakable')
  await expect(start).toBeInViewport({ ratio: 1 })
  await start.click()
  const skill = page.getByRole('button', { name: /^Use Barrage for Lucy/ })
  await expect(skill).toBeEnabled()
  const ring = page.getByRole('region', { name: 'Arena ring' })
  const initialTop = (await ring.boundingBox())!.y
  const marker = ring.getByRole('button', { name: /^Use Barrage from Lucy .* on Sarah/ })
  await marker.click()
  await expect(marker).toHaveCount(0)
  await expect(skill).toContainText('Queued')
  await expect(skill).toBeDisabled()
  stage = 'impact'
  const feedback = page.locator('.arena-preview-shell [role=status]')
  await expect(feedback).toContainText('Sarah Lyons of the Brotherhood −12')
  await expect(feedback).toContainText('Maximus Decimus Meridius −12')
  await expect(feedback).toHaveText(/^Barrage.*Maximus.*Sarah/s)
  expect((await ring.boundingBox())!.y).toBeCloseTo(initialTop, 0)
  await feedback.locator('summary').click()
  await expect(feedback.locator('details')).toHaveAttribute('open', '')
  await expect(page.getByRole('button', { name: 'Stop fight' })).toBeInViewport({ ratio: 1 })
  expect(requests).toEqual([{ fighter_id: 'Lucy' }])
})
