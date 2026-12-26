import { expect, test, type Locator } from '@playwright/test'
import { AUTH_USER } from './support/data'

const runDuration = (scene: Locator) =>
  scene.evaluate((el) =>
    Number(
      el
        .getAnimations({ subtree: true })
        .find((a) => a.id === 'combat-run')
        ?.effect?.getTiming().duration ?? 0
    )
  )

test.beforeEach(async ({ page }) => {
  // Reloading a variant restores the fixture token and triggers a session lookup.
  await page.route('**/api/v1/users/me', (route) => route.fulfill({ json: AUTH_USER }))
  await page.clock.install()
  await page.clock.pauseAt(new Date())
  await page.goto('/tests/e2e/fixtures/combat-playback.html', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('region', { name: 'Arena ring' })).toBeVisible()
})

for (const width of [390, 1280]) {
  test(`Arena synchronizes skills, ordinary attacks and final KOs at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    const ring = page.getByRole('region', { name: 'Arena ring' })
    const bob = ring.getByRole('progressbar', { name: 'Bob HP' })
    const delta = ring.getByRole('progressbar', { name: 'Delta HP' })
    await page.getByRole('button', { name: 'Play Arena turn' }).click()
    await expect(bob).toHaveAttribute('aria-valuenow', '100')
    await expect(ring.locator('.damage-number')).toHaveCount(0)
    const attacker = ring.locator('[aria-current="true"] .combat-body')
    await expect(attacker).toHaveCSS('animation-name', /^combat-brace-/)
    await expect(attacker).toHaveCSS('--travel', '8px')
    const bobMeterBounds = await bob.boundingBox()
    await page.clock.runFor(250)
    await expect(attacker).toHaveCSS('animation-name', /^combat-recoil-/)
    await expect(ring.locator('.armor-sparks')).toHaveCount(1)
    expect(await bob.boundingBox()).toEqual(bobMeterBounds)
    await expect(bob).toHaveAttribute('aria-valuenow', '92')
    await expect(delta).toHaveAttribute('aria-valuenow', '92')
    await expect(ring.locator('.damage-number')).toHaveCount(2)
    await page.clock.runFor(450)
    await expect(bob).toHaveAttribute('aria-valuenow', '88')
    await page.clock.runFor(350)
    await expect(delta).toHaveAttribute('aria-valuenow', '87')
    await page.clock.runFor(200)
    await page.getByRole('button', { name: 'Finish Arena' }).click()
    await expect(ring).toBeVisible()
    await page.clock.runFor(250)
    await expect(bob).toHaveAttribute('aria-valuenow', '0')
    await expect(ring.getByText('KO', { exact: true })).toHaveCount(2)
    await page.screenshot({
      path: testInfo.outputPath(`combat-impact-${width}.png`),
      fullPage: true,
    })
    await page.clock.runFor(300)
    await expect(page.getByRole('status')).toHaveText('Arena complete')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test(`incident responders attack individually without skills at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    const scene = page.getByRole('region', { name: 'Incident live status' })
    await page.getByRole('button', { name: 'Play incident round' }).click()
    const actors = scene.locator('.incident-responder')
    await expect(actors.nth(0)).toHaveAttribute('aria-current', 'true')
    await expect(actors.nth(1)).not.toHaveAttribute('aria-current', 'true')
    await page.clock.runFor(350)
    await expect(actors.nth(1)).toHaveAttribute('aria-current', 'true')
    await page.clock.runFor(499 + (await runDuration(scene)))
    await expect(scene).not.toContainText('Alice: 90')
    await page.clock.runFor(1)
    await expect(scene).toContainText('Alice: 90 of 100 HP')
    await expect(actors.nth(1).locator('.damage-number')).toHaveCount(0)
    await expect(scene.getByRole('button', { name: /^Use / })).toHaveCount(0)
  })
}

test('reduced motion keeps impacts readable without moving effects', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Play Arena turn' }).click()
  await expect(page.locator('.combat-effect').first()).toHaveCSS('animation-name', 'none')
  await expect(page.locator('[aria-current="true"] .combat-body').first()).toHaveCSS(
    'animation-name',
    'none'
  )
  await page.clock.runFor(250)
  await expect(page.locator('.damage-number').first()).toHaveCSS('animation-name', 'none')
  await expect(page.getByRole('progressbar', { name: 'Bob HP' })).toHaveAttribute(
    'aria-valuenow',
    '92'
  )
})

test('incident melee reaches the front raider and damage clears the counter', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  const scene = page.locator('.incident-scene')
  await page.getByRole('button', { name: 'Play incident round' }).click()
  await page.clock.runFor(350)
  const run = await runDuration(scene)
  expect(run).toBeGreaterThan(150)
  await page.clock.runFor(run + 160)
  const actor = scene.locator('.incident-actor').nth(1)
  const front = scene.locator('.raider-slot').first()
  await scene
    .locator('.incident-responder')
    .nth(1)
    .evaluate((el) => {
      for (const animation of el.getAnimations()) {
        animation.pause()
        animation.finish()
      }
    })
  const a = (await actor.boundingBox())!
  const b = (await front.boundingBox())!
  expect(b.x + b.width / 2 - a.x - a.width / 2).toBeLessThan(a.height * 0.65)
  const slot = (await scene.locator('.incident-responder').nth(1).boundingBox())!
  expect(slot.x + slot.width / 2).toBeCloseTo(a.x + a.width / 2, 0)
  await expect(front.locator('.combat-body--hit')).toHaveCount(1)
  const counter = (await scene.locator('.threat-remaining').boundingBox())!
  const number = (await front.locator('.damage-number').last().boundingBox())!
  expect(number.y).toBeGreaterThan(counter.y + counter.height)
  await page.clock.runFor(600)
  expect((await actor.boundingBox())!.x).toBeCloseTo(a.x, 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(async () => (await actor.boundingBox())!.x).toBeLessThan(a.x - 10)
})

test('attackers from the left fight as an exact mirror image', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  const scene = page.locator('.incident-scene')
  // Distances from the threat's wall: defenders, their companion, then the raiders.
  const play = async (side: 'left' | 'right') => {
    await page.goto(
      `/tests/e2e/fixtures/combat-playback.html?side=${side}&pet=CX404&weapon=gun-pistol`
    )
    const measure = () =>
      scene.evaluate((el, left) => {
        const wall = el.getBoundingClientRect()
        const parts = '.incident-actor, .combat-pet, .raider-slot'
        return Array.from(el.querySelectorAll(parts), (part) => {
          const box = part.getBoundingClientRect()
          return Math.round(left ? box.left - wall.left : wall.right - box.right)
        })
      }, side === 'left')
    await expect(scene.locator('.raider-slot canvas').first()).toBeAttached()
    const frames = [await measure()]
    await page.getByRole('button', { name: 'Play incident round' }).click()
    for (let shot = 0; shot < 4; shot += 1) {
      await page.clock.runFor(2_000)
      frames.push(await measure())
    }
    return frames
  }
  const right = await play('right')
  const left = await play('left')
  expect(right.at(-1)).not.toEqual(right[0])
  for (const [frame, parts] of right.entries())
    for (const [part, distance] of parts.entries())
      expect(Math.abs(left[frame]![part]! - distance), `frame ${frame} part ${part}`).toBeLessThan(
        3
      )
})

test('reduced motion keeps incident feedback without a melee advance', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/combat-playback.html?pet=CX404')
  const scene = page.locator('.incident-scene')
  await page.getByRole('button', { name: 'Play incident round' }).click()
  await page.clock.runFor(165)
  await expect(scene.locator('[data-assist]')).toHaveCount(0)
  expect(await scene.locator('.combat-pet').evaluate((el) => el.getAnimations().length)).toBe(0)
  await page.clock.runFor(345)
  const actor = scene.locator('.incident-actor').nth(1)
  expect(await actor.evaluate((el) => el.parentElement!.getAnimations().length)).toBe(0)
  await expect(scene.locator('[data-impact="strike"]')).toHaveCSS('animation-name', 'none')
  await expect(scene.locator('.combat-body--hit')).toHaveCSS('animation-name', 'none')
  await expect(scene.locator('.raider-slot .damage-number').last()).toHaveText('-4')
})

for (const [weapon, effect, artwork] of [
  ['gun-shotgun', 'burst', 'scatter'],
  ['heavy-automatic', 'burst', 'burst'],
  ['energy-rifle', 'beam', 'beam'],
  ['heavy-flamer', 'flame', 'flame'],
]) {
  test(`incident draws ${artwork} for ${weapon} at impact`, async ({ page }) => {
    await page.goto(`/tests/e2e/fixtures/combat-playback.html?weapon=${weapon}&effect=${effect}`)
    await page.getByRole('button', { name: 'Play incident round' }).click()
    const flash = page.locator(`[data-impact="${artwork}"]`)
    await expect(flash).toHaveCount(0)
    await page.clock.runFor(150)
    await expect(flash).toBeVisible()
    await page.clock.runFor(200)
    await expect(flash).toHaveCount(0)
  })
}

for (const [pet, species] of [
  ['CX404', 'dog'],
  ['Abyssinian', 'cat'],
  ['Polly', 'macaw'],
  ['Alien Drone', 'drone'],
  ['Mini Deathclaw', 'mini-deathclaw'],
  ['Rollerbrain', 'rollerbrain'],
]) {
  test(`${species} assists its owner and holds its combat position`, async ({ page }) => {
    await page.goto(
      '/tests/e2e/fixtures/combat-playback.html?' +
        new URLSearchParams({
          pet,
          name: species === 'cat' ? 'Piper' : 'Alice',
          weapon: species === 'cat' ? 'melee-blunt' : 'gun-pistol',
          effect: species === 'cat' ? 'strike' : 'shot',
        })
    )
    const scene = page.locator('.incident-scene')
    const companion = scene.locator('.combat-pet')
    await page.setViewportSize({ width: 1280, height: 1500 })
    await expect
      .poll(async () => {
        await page.clock.runFor(100)
        return companion.locator('canvas').getAttribute('data-clip')
      })
      .toBeTruthy()
    const home = (await companion.boundingBox())!
    await page.getByRole('button', { name: 'Play incident round' }).click()
    const variant = species !== 'mini-deathclaw'
    const run = await runDuration(scene)
    if (species === 'dog' || species === 'cat') {
      expect(run).toBeGreaterThan(350)
      await page.clock.runFor(180)
      await expect(companion.locator('canvas')).toHaveAttribute('data-clip', 'Run')
      if (species === 'cat')
        await expect(
          scene.locator('.incident-actor').first().locator('canvas[data-body]')
        ).toHaveAttribute('data-clip', 'runBat')
      await expect(scene.locator('.damage-number')).toHaveCount(0)
      await page.clock.runFor(run - 180)
    } else if (run) await page.clock.runFor(run)
    const contactMs = variant ? 350 : 150
    await page.clock.runFor(120)
    if (variant) {
      await expect(companion.locator('canvas')).toHaveAttribute('data-clip', /^Fight_Attack/)
      await expect(scene.locator('[data-assist]')).toHaveCount(0)
    }
    await page.clock.runFor(contactMs - 120 + 15)
    await expect(scene.locator(`[data-assist="${species}"]`)).toHaveCount(1)
    await expect(scene.locator('.damage-number')).toHaveCount(1)
    await scene
      .locator('.incident-responder')
      .first()
      .evaluate(
        (el, time) => {
          for (const a of el.getAnimations({ subtree: true })) {
            a.pause()
            a.currentTime = time
          }
        },
        run + contactMs + 15
      )
    const contact = (await companion.boundingBox())!
    const front = (await scene.locator('.raider-slot').first().boundingBox())!
    if (species !== 'drone') expect(contact.x + contact.width).toBeGreaterThan(front.x)
    if (species === 'macaw')
      expect(contact.y + contact.height).toBeLessThan(front.y + front.height * 0.65)
    await page.clock.runFor(variant ? 390 : 190)
    const held = (await companion.boundingBox())!
    if (species === 'drone') expect(held.x).toBeCloseTo(home.x, 0)
    else {
      expect(held.x).toBeGreaterThan(home.x + 10)
      expect(held.x + held.width).toBeGreaterThan(front.x)
      await page.clock.runFor(800)
      expect((await companion.boundingBox())!.x).toBeCloseTo(held.x, 0)
    }
    await expect(scene.locator('[data-assist]')).toHaveCount(0)
  })
}

test('live Arena caps the approach and waits for contact before dealing damage', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/tests/e2e/fixtures/combat-playback.html?live')
  const ring = page.getByRole('region', { name: 'Arena ring' })
  await page.getByRole('button', { name: 'Play Arena turn' }).click()
  await page.clock.runFor(900)
  const run = await runDuration(ring)
  expect(run).toBeGreaterThan(150)
  const actor = ring.locator('[data-arena-actor="c"]')
  const speed = await actor.evaluate((el) => {
    const animation = el
      .closest('.ring-fighter')!
      .getAnimations()
      .find((a) => a.id === 'combat-run')!
    animation.pause()
    animation.currentTime = 0
    const start = el.getBoundingClientRect()
    animation.currentTime = 100
    return (Math.abs(el.getBoundingClientRect().x - start.x) * 10) / start.height
  })
  expect(speed).toBeGreaterThan(0)
  expect(speed).toBeLessThanOrEqual(3.01)
  await page.clock.runFor(run + 149)
  await expect(ring.locator('.damage-number').filter({ hasText: '-5' })).toHaveCount(0)
  await page.clock.runFor(1)
  await expect(ring.locator('.damage-number').filter({ hasText: '-5' })).toHaveCount(1)
})
