import { test, expect, type Page } from '@playwright/test'
import { servePlaceholderArt, serveStatic } from './support/api'

test.beforeEach(async ({ page }) => {
  await servePlaceholderArt(page)
})

const horizontalScale = (element: Element) => {
  let scale = 1
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.scale !== 'none') scale *= Number(style.scale.split(' ')[0])
    if (style.transform !== 'none') scale *= new DOMMatrix(style.transform).a
  }
  return scale
}

test('creature damage feedback respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/arena-ring.html?damage')
  const damage = page.getByText('-15', { exact: true })
  await expect(damage).toHaveCSS('animation-name', 'none')
  await expect(damage.locator('..')).toHaveAttribute('aria-hidden', 'true')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(damage).toHaveCSS('animation-name', /damage-float/)
})

for (const width of [390, 1280]) {
  test(`skill impact artwork remains visible with reduced motion at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const image = page.waitForResponse((response) =>
      response.url().includes('/assets/combat/skill-hit.webp')
    )
    await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&pet-attack=1&skill-hit=1')
    expect((await image).ok()).toBe(true)
    const impact = page.locator('.skill-hit')
    await expect(impact).toHaveCount(1)
    await expect(impact).toBeVisible()
    await expect(impact).toHaveCSS('animation-name', 'none')
    await expect(impact).toHaveCSS('background-position', '26.6667% 0px')
  })
}

for (const actor of ['Alpha', 'Bravo']) {
  test(`${actor}'s attack effect is anchored toward the opposing fighter`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`/tests/e2e/fixtures/arena-ring.html?mode=duel&pet-attack=1&actor=${actor}`)
    const fighters = page.locator('.ring-fighter')
    const attacker = fighters.filter({
      has: page.locator(`.fighter-meters span[title="${actor}"]`),
    })
    const motion = attacker.locator('.combatant-motion').first()
    const effect = motion.locator('.combat-effect')
    const [bodyBox, effectBox] = await Promise.all([motion.boundingBox(), effect.boundingBox()])
    expect(bodyBox).not.toBeNull()
    expect(effectBox).not.toBeNull()
    const displacement = effectBox!.x + effectBox!.width / 2 - bodyBox!.x - bodyBox!.width / 2
    expect(actor === 'Alpha' ? displacement : -displacement).toBeGreaterThan(bodyBox!.width * 0.4)
  })
}

test('damaged fighters show a red cue without highlighting the attacker or pets', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&pets=1&pet-attack=1')
  const fighters = page.locator('.ring-fighter')
  const attacker = fighters.filter({ has: page.locator('.fighter-meters span[title="Alpha"]') })
  const target = fighters.filter({ has: page.locator('.fighter-meters span[title="Bravo"]') })
  const targetBody = target.locator('.fighter-portrait > .combatant-motion > .combat-body')
  const attackerBody = attacker.locator('.fighter-portrait > .combatant-motion > .combat-body')
  await expect(targetBody).toHaveCSS('filter', /drop-shadow.*rgb\(255, 0, 0\)/)
  await expect(attackerBody).toHaveCSS('filter', 'none')
  await expect(target.locator('.combat-pet .combat-body')).toHaveCSS('filter', 'none')
})

test('fighters and pets have soft ground shadows that stay on the floor during attacks', async ({
  page,
}) => {
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&pets=1&pet-attack=1')
  const actors = page.locator('.combatant-motion')
  await expect(actors).toHaveCount(4)
  for (const actor of await actors.all()) {
    const shadow = await actor.evaluate((element) => {
      const style = getComputedStyle(element, '::before')
      return {
        content: style.content,
        width: parseFloat(style.width),
        height: parseFloat(style.height),
        bottom: style.bottom,
        filter: style.filter,
        pointerEvents: style.pointerEvents,
        transform: style.transform,
      }
    })
    expect(shadow.content).toBe('""')
    expect(shadow.width).toBeGreaterThan(shadow.height * 3)
    expect(shadow.height).toBeGreaterThan(0)
    expect(shadow.bottom).toBe('0px')
    expect(shadow.filter).toContain('blur')
    expect(shadow.pointerEvents).toBe('none')
  }
})

for (const actor of ['Alpha', 'Bravo']) {
  test(`${actor}'s pet lunges inward without damage effects`, async ({ page }) => {
    await page.goto(
      `/tests/e2e/fixtures/arena-ring.html?mode=duel&pets=1&pet-attack=1&actor=${actor}`
    )
    const fighter = page
      .locator('.ring-fighter')
      .filter({ has: page.locator(`.fighter-meters span[title="${actor}"]`) })
    const body = fighter.locator('.combat-pet .combat-body')
    await expect(body).toHaveClass(/combat-body--attack/)
    await expect(fighter.locator('.combat-pet canvas[data-pet]')).toHaveAttribute(
      'data-clip',
      'Fight_Attack'
    )
    const movement = await body.evaluate((element) => {
      for (const animation of element.getAnimations()) {
        animation.pause()
        animation.currentTime = 50
      }
      return new DOMMatrixReadOnly(getComputedStyle(element).transform).m41
    })
    expect(actor === 'Alpha' ? movement : -movement).toBeGreaterThan(0)
    await expect(page.locator('.combat-pet .combat-body--hit')).toHaveCount(0)
    await expect(page.locator('.combat-pet .combat-effect')).toHaveCount(0)
  })
}

test('a pet stays unharmed when its owner is knocked out', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&pets=1&knocked-out=Alpha')
  const pet = page.locator('.ring-fighter').first().locator('.combat-pet')
  await expect(pet).toBeVisible()
  const opacity = await pet.evaluate((element) => {
    let value = 1
    for (let node: Element | null = element; node; node = node.parentElement)
      value *= Number(getComputedStyle(node).opacity)
    return value
  })
  expect(opacity).toBe(1)
  await expect(pet.locator('.combat-body--hit')).toHaveCount(0)
})

for (const width of [390, 1280]) {
  for (const mode of ['duel', 'hunt']) {
    test(`pets share their owners' ground without extra fighters in ${mode} at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await serveStatic(page, {
        map: {
          CX404: 'pet_images/FOS CX404.png',
          'American Shorthair': 'pet_images/FOS American Shorthair.png',
        },
      })
      await page.goto(`/tests/e2e/fixtures/arena-ring.html?mode=${mode}&pets=1&portrait=1`)
      const ring = page.getByRole('region', { name: 'Arena ring' })
      const pets = ring.locator('.combat-pet')
      await expect(pets).toHaveCount(2)
      const bounds = (await ring.boundingBox())!
      for (const pet of await pets.all()) {
        await expect(pet.locator('canvas[data-pet]')).toBeVisible()
        const box = (await pet.boundingBox())!
        const owner = (await pet.locator('..').boundingBox())!
        expect(Math.abs(box.y + box.height - owner.y - owner.height)).toBeLessThan(1)
        expect(box.height).toBeLessThan(owner.height * 0.4)
        expect(box.x).toBeGreaterThanOrEqual(bounds.x)
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width)
      }
      await expect(ring.locator('.ring-fighter')).toHaveCount(mode === 'duel' ? 2 : 4)
    })
  }
}

for (const width of [390, 1280]) {
  test(`ring depth, scale and themed activation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await servePlaceholderArt(page)
    await page.goto('/tests/e2e/fixtures/arena-ring.html')
    const ring = page.getByRole('region', { name: 'Arena ring' })
    const actors = ring.locator('.ring-fighter')
    const front = await actors.nth(0).boundingBox()
    const rear = await actors.nth(1).boundingBox()
    expect(rear!.y + rear!.height).toBeLessThan(front!.y + front!.height)
    const large = await ring.getByAltText('deathclaw#0', { exact: true }).boundingBox()
    const small = await ring.getByAltText('radroach-swarm#1', { exact: true }).boundingBox()
    expect(large!.width).toBeGreaterThan(small!.width * 2)
    expect(large!.height).toBeGreaterThan(small!.height * 2)
    const activate = ring.getByRole('button', {
      name: 'Use Aimed Shot from Alpha on deathclaw#0',
      exact: true,
    })
    const themeColor = await ring
      .getByText('Alpha', { exact: true })
      .evaluate((el) => getComputedStyle(el).color)
    await expect(activate).toHaveCSS('color', themeColor)
    await activate.hover()
    const tooltip = page.locator('[data-slot="tooltip-content"]')
    await expect(tooltip).toBeVisible()
    await expect(tooltip).toContainText('Alpha · Aimed Shot')
    await expect(tooltip).toHaveCSS('color', themeColor)
    await activate.click()
    await expect(activate).toHaveCount(0)
    await expect(actors.nth(0)).toContainText('QUEUED')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('countdown is centered in the preview and clears when combat begins', async ({ page }) => {
  await page.route('**/static/**', (route) => route.abort())
  await page.goto('/tests/e2e/fixtures/arena-ring.html?countdown=3', {
    waitUntil: 'domcontentloaded',
  })
  const ring = page.getByRole('region', { name: 'Arena ring' })
  await expect(ring.getByRole('status')).toContainText('STARTING IN')
  await expect(ring.locator('.countdown-number')).toHaveText('3')
  const scene = await ring.boundingBox()
  const counter = await ring.locator('.countdown-number').boundingBox()
  expect(Math.abs(counter!.x + counter!.width / 2 - (scene!.x + scene!.width / 2))).toBeLessThan(2)
  await expect(ring.getByRole('button', { name: /from Alpha/ })).toHaveCount(0)
  await expect(ring.locator('.countdown-number')).toHaveCount(0)
  await expect(ring.getByRole('button', { name: /from Alpha/ })).toBeEnabled()
})

for (const width of [390, 1280]) {
  test(`duel fighters center in mirrored halves at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel')
    const ring = page.getByRole('region', { name: 'Arena ring' })
    const actors = ring.locator('.ring-fighter')
    await expect(actors).toHaveCount(2)
    const scene = (await ring.boundingBox())!
    const a = (await actors.nth(0).boundingBox())!
    const b = (await actors.nth(1).boundingBox())!
    const centerA = a.x + a.width / 2
    const centerB = b.x + b.width / 2
    expect(centerA).toBeLessThan(scene.x + scene.width / 2)
    expect(centerB).toBeGreaterThan(scene.x + scene.width / 2)
    expect(Math.abs((centerA + centerB) / 2 - (scene.x + scene.width / 2))).toBeLessThan(1)
    for (const actor of await actors.all()) {
      const box = (await actor.boundingBox())!
      const half = (await actor.locator('..').boundingBox())!
      expect(Math.abs(box.x + box.width / 2 - (half.x + half.width / 2))).toBeLessThan(1)
    }
    expect(Math.abs(a.y + a.height - (b.y + b.height))).toBeLessThan(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('team B portrait faces inward while its skill control stays upright', async ({ page }) => {
  await page.route('**/static/test-dweller.png', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path d="M0 0h100L0 100z" fill="green"/></svg>',
    })
  )
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&portrait=1')
  const defender = page.getByRole('region', { name: 'Arena ring' }).locator('.ring-fighter').nth(1)
  const marker = defender.getByRole('button', { name: 'Use Aimed Shot from Alpha on Bravo' })
  expect(await marker.evaluate(horizontalScale)).toBeGreaterThan(0)
  expect(
    await defender.getByAltText('Bravo', { exact: true }).evaluate(horizontalScale)
  ).toBeLessThan(0)
})

for (const { label, query, flipped } of [
  {
    label: 'a team B robot creature',
    query: '?enemy=training-eyebot&robot=training-eyebot%230',
    flipped: true,
  },
  {
    label: 'a team B non-robot creature',
    query: '?enemy=training-eyebot',
    flipped: false,
  },
  {
    label: 'a team A robot creature',
    query: '?mode=duel&teamA=training-eyebot&robot=training-eyebot%230',
    flipped: false,
  },
]) {
  test(`production ring renders ${label} ${flipped ? 'mirrored toward the enemy' : 'unmirrored'}`, async ({
    page,
  }) => {
    await page.goto(`/tests/e2e/fixtures/arena-ring.html${query}`)
    const image = page.getByAltText('training-eyebot#0', { exact: true })
    await expect(image).toBeVisible()
    const scale = await image.evaluate(horizontalScale)
    if (flipped) expect(scale).toBeLessThan(0)
    else expect(scale).toBeGreaterThan(0)
  })
}

for (const [creature, lift] of [
  ['bloatfly', 0.2],
  ['training-eyebot', 0.2 / 0.7],
  ['training-mr-handy', 0.2],
  ['deathclaw', 0],
] as const) {
  test(`${creature} floats at its intended height while its shadow stays on the floor`, async ({
    page,
  }) => {
    await page.goto(`/tests/e2e/fixtures/arena-ring.html?enemy=${creature}`)
    const motion = page
      .locator('.ring-fighter')
      .filter({ has: page.getByTitle(`${creature}#0`, { exact: true }) })
      .locator('.fighter-portrait > .combatant-motion')
    const geometry = await motion.evaluate((element) => {
      const frame = element.getBoundingClientRect()
      const image = element.querySelector('img')!.getBoundingClientRect()
      return {
        lift: (frame.bottom - image.bottom) / frame.height,
        shadowBottom: getComputedStyle(element, '::before').bottom,
        imageTop: image.top,
        metersBottom: element
          .closest('.ring-fighter')!
          .querySelector('.fighter-meters')!
          .getBoundingClientRect().bottom,
      }
    })
    expect(geometry.lift).toBeCloseTo(lift, 2)
    expect(geometry.shadowBottom).toBe('0px')
    expect(geometry.metersBottom).toBeLessThanOrEqual(geometry.imageTop + 0.1)
  })
}

test('raider creatures render animated rigs and keep their seeded silhouettes', async ({
  page,
}) => {
  await servePlaceholderArt(page)
  await page.goto('/tests/e2e/fixtures/arena-ring.html?enemy=raider&second=raider')
  const ring = page.getByRole('region', { name: 'Arena ring' })
  const raiders = ring.locator('canvas[data-raider]')
  await expect(raiders).toHaveCount(2)
  for (const raider of await raiders.all()) {
    await expect(raider).toBeVisible()
    await expect(raider).toHaveAttribute(
      'data-clip',
      (await raider.getAttribute('data-raider')) === 'gristle' ? 'idleBat' : 'idle'
    )
    const box = (await raider.boundingBox())!
    expect(box.width).toBeGreaterThan(20)
    expect(box.height).toBeGreaterThan(20)
  }
})

test('raider attackers switch to their equipped weapon clip', async ({ page }) => {
  await servePlaceholderArt(page)
  await page.goto('/tests/e2e/fixtures/arena-ring.html?enemy=raider&pet-attack=1&actor=raider%230')
  const ring = page.getByRole('region', { name: 'Arena ring' })
  const armed = ring.locator('canvas[data-raider="jinx"]')
  await expect(armed).toBeVisible()
  await expect(armed).toHaveAttribute('data-clip', 'attackRifle')

  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?enemy=raider&second=raider&pet-attack=1&actor=raider%231'
  )
  const melee = ring.locator('canvas[data-raider="gristle"]')
  await expect(melee).toBeVisible()
  await expect(melee).toHaveAttribute('data-clip', 'attackBat')
})

const setArenaBeat = (
  page: Page,
  phase: 'prepare' | 'impact' | null,
  actor?: string,
  effect?: string
) =>
  page.evaluate((detail) => window.dispatchEvent(new CustomEvent('arena-phase', { detail })), {
    phase,
    actor,
    effect,
  })

test('arena dogs stand taller than cats with both pets planted on the floor', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pets')
  const pets = page.locator('.combat-pet canvas')
  await expect(pets).toHaveCount(2)
  for (const species of ['dog', 'cat']) {
    const canvas = page.locator(`canvas[data-pet="${species}"]`)
    await expect(canvas).toBeVisible()
    const pet = (await canvas.boundingBox())!
    const owner = (await page.locator('[data-arena-actor]').filter({ has: canvas }).boundingBox())!
    expect(pet.height / owner.height).toBeGreaterThan(species === 'dog' ? 0.6 : 0.3)
    expect(pet.y + pet.height).toBeCloseTo(owner.y + owner.height, 0)
  }
})

test('the cat holds close after a melee attack', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pets')
  const cat = page.locator('.combat-pet').last()
  const canvas = cat.locator('canvas')
  await expect(canvas).toHaveAttribute('data-clip', 'Fight_Stand')
  await setArenaBeat(page, 'prepare', 'Bravo', 'punch')
  await expect(canvas).toHaveAttribute('data-clip', 'Run')
  await setArenaBeat(page, 'impact', 'Bravo', 'punch')
  await expect(canvas).toHaveAttribute('data-clip', 'Fight_Attack')
  const peak = await cat.evaluate((el) => {
    return el
      .getAnimations()
      .flatMap(({ effect }) => (effect instanceof KeyframeEffect ? effect.getKeyframes() : []))
      .find((frame) => frame.offset === 0.26)?.transform
  })
  expect(peak).toMatch(/translate\(-.+px, -/)
  await setArenaBeat(page, null)
  await expect(canvas).toHaveAttribute('data-clip', 'Fight_Stand')
  const opponent = (await page.locator('[data-arena-actor="Alpha"]').boundingBox())!
  const held = (await cat.boundingBox())!
  expect(held.x + held.width / 2 - opponent.x - opponent.width / 2).toBeLessThan(
    opponent.height * 0.65
  )
  await setArenaBeat(page, 'prepare', 'Bravo', 'punch')
  expect((await cat.boundingBox())!.x).toBeCloseTo(held.x, 0)
})

test('the dog holds close while its ranged owner stays back', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pets')
  const dog = page.locator('.combat-pet').first()
  const owner = page.locator('[data-arena-actor="Alpha"]')
  const home = (await owner.boundingBox())!
  const front = (await page.locator('[data-arena-actor="Bravo"]').boundingBox())!
  await setArenaBeat(page, 'prepare', 'Alpha', 'shot')
  await setArenaBeat(page, 'impact', 'Alpha', 'shot')
  await setArenaBeat(page, null)
  const held = (await dog.boundingBox())!
  expect(held.x + held.width).toBeGreaterThan(front.x)
  expect((await owner.boundingBox())!.x).toBeCloseTo(home.x, 0)
  await setArenaBeat(page, 'prepare', 'Bravo', 'punch')
  await setArenaBeat(page, 'impact', 'Bravo', 'punch')
  await setArenaBeat(page, null)
  const left = (await dog.boundingBox())!
  const right = (await page.locator('.combat-pet').last().boundingBox())!
  expect(right.x + right.width / 2 - left.x - left.width / 2).toBeGreaterThan(home.height * 0.4)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(async () => (await dog.boundingBox())!.x).toBeLessThan(held.x - 10)
})

test('Aimed Shot locks onto the opposing fighter during windup only', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/arena-ring.html?mode=duel&live&skill-hit&icon=gun-rifle')
  await expect(page.locator('[data-arena-actor]')).toHaveCount(2)
  await setArenaBeat(page, 'prepare', 'Alpha', 'shot')
  await expect(page.locator('[data-arena-actor="Bravo"] .skill-lock')).toBeVisible()
  await expect(page.locator('.skill-lock')).toHaveCount(1)
  await setArenaBeat(page, 'impact', 'Alpha', 'shot')
  await expect(page.locator('.skill-lock')).toHaveCount(0)
  await expect(page.locator('.skill-hit')).toHaveCount(1)
})

test('Cleave stops before the near opponent even when the far target is first', async ({
  page,
}) => {
  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?live&pet-attack&enemy=raider&target=raider%230&second-target=radroach-swarm%231&skill-hit&icon=melee-edged&effect=sweep'
  )
  await expect(page.locator('.skill-hit')).toHaveCount(2)
  const [actor, , far, near] = await page
    .locator('[data-arena-actor]')
    .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().x))
  expect(actor).toBeLessThan(near)
  expect(near).toBeLessThan(far)
})

test('Beam Sweep crosses each enemy in the action once, including left-facing fire', async ({
  page,
}) => {
  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?live&pet-attack&actor=raider%230&enemy=raider&target=Alpha&second-target=Charlie&skill-hit&icon=energy-rifle&effect=pulse'
  )
  const rays = page.locator('.arena-tracer')
  await expect(rays).toHaveCount(2)
  for (const ray of await rays.all()) {
    const angles = await ray.evaluate((el) => {
      const effect = el.getAnimations()[0]?.effect
      return effect instanceof KeyframeEffect
        ? effect
            .getKeyframes()
            .map((frame) => Number(/rotate\(([^r]+)rad/.exec(String(frame.transform))?.[1]))
        : []
    })
    expect(angles).toHaveLength(3)
    expect(angles[0]).toBeGreaterThan(angles[1])
    expect(angles[1]).toBeGreaterThan(angles[2])
    expect(angles[0] - angles[2]).toBeLessThan(Math.PI / 2)
  }
})

for (const [query, weapon, idle, attack, hit, effect] of [
  ['weapon=sniper+rifle', 'sniperRifle', 'idleRifle', 'attackRifle', 'hitRifle', 'shot'],
  ['weapon=pool+cue&grip=melee-blunt', 'pipe', 'idlePipe', 'attackPipe', 'hitPipe', 'thrust'],
  ['grip=gun-pistol', 'pistol', 'idleGun', 'attackGun', 'hitGun', 'shot'],
  ['grip=unarmed', null, 'guard', 'attack', 'hit', 'punch'],
] as const) {
  test(`Piper keeps her ${weapon ?? 'fists'} through an attack and a hit`, async ({ page }) => {
    await page.goto(`/tests/e2e/fixtures/arena-ring.html?mode=duel&live&legendary&${query}`)
    const actor = page.locator('canvas[data-body="Piper"]')
    await expect(actor).toHaveAttribute('data-clip', idle)
    const original = await actor.elementHandle()
    for (const [phase, fighter, clip] of [
      ['prepare', 'Alpha', attack],
      ['impact', 'Alpha', attack],
      [null, 'Alpha', idle],
      ['impact', 'Bravo', hit],
      [null, 'Bravo', idle],
    ] as const) {
      await setArenaBeat(page, phase, fighter, fighter === 'Alpha' ? effect : 'shot')
      await expect(actor).toHaveAttribute('data-clip', clip)
      expect(await actor.getAttribute('data-weapon')).toBe(weapon)
      expect(await original.evaluate((el) => el.isConnected)).toBe(true)
    }
  })
}

for (const actor of ['Alpha', 'Bravo']) {
  test(`Arena melee stays in reach between turns — ${actor}`, async ({ page }) => {
    await page.setViewportSize({ width: actor === 'Alpha' ? 390 : 1280, height: 800 })
    await page.goto(
      `/tests/e2e/fixtures/arena-ring.html?mode=duel&live&actor=${actor}&effect=punch`
    )
    const enemy = actor === 'Alpha' ? 'Bravo' : 'Alpha'
    const bodies = page.locator('.fighter-portrait > .combatant-motion')
    await expect(bodies).toHaveCount(2)
    const gap = () =>
      bodies.evaluateAll(([a, b]) => {
        const center = (el: Element) => {
          const rect = el.getBoundingClientRect()
          return rect.x + rect.width / 2
        }
        return Math.abs(center(a) - center(b))
      })
    const initial = await gap()
    const meter = page.getByRole('progressbar', { name: `${actor} HP` })
    const meterBox = await meter.boundingBox()
    await setArenaBeat(page, 'prepare')
    await expect.poll(gap).toBeLessThan(initial / 2)
    await setArenaBeat(page, 'impact')
    const recoil = await bodies.evaluateAll((nodes) => {
      const seek = (ms: number) => {
        for (const el of nodes)
          for (const animation of el.getAnimations()) {
            animation.pause()
            animation.currentTime = ms
          }
        return Math.abs(
          nodes[0].getBoundingClientRect().left - nodes[1].getBoundingClientRect().left
        )
      }
      return { kick: seek(45), settled: seek(200) }
    })
    const contact = await gap()
    expect(recoil.kick).toBeGreaterThan(recoil.settled)
    expect(contact).toBeLessThan(initial / 2)
    expect(contact).toBeGreaterThan(20)
    await setArenaBeat(page, null)
    expect(await gap()).toBeCloseTo(contact, 0)
    expect(await meter.boundingBox()).toEqual(meterBox)
    const marker = page.getByRole('button', { name: `Use Aimed Shot from ${enemy} on ${actor}` })
    await expect(marker).toBeVisible()
    await marker.click()
    await expect(marker).toHaveCount(0)
    expect(await gap()).toBeCloseTo(contact, 0)
    await setArenaBeat(page, 'prepare')
    expect(await gap()).toBeCloseTo(contact, 0)
    await setArenaBeat(page, 'impact', enemy, 'beam')
    const ray = page.locator('.arena-tracer')
    await expect(ray).toHaveCount(1)
    const span = await ray.evaluate((el) => {
      const [animation] = el.getAnimations()
      animation.pause()
      animation.currentTime = 20
      return el.getBoundingClientRect().width
    })
    expect(span).toBeGreaterThan(0)
    expect(span).toBeLessThan(contact)
    await setArenaBeat(page, null)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(gap).toBeCloseTo(initial, 0)
  })
}

test('two melee allies can engage the last enemy without standing on each other', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?live&enemy=raider&pet-attack&effect=punch&target=raider%230&knocked-out=radroach-swarm%231'
  )
  const fighters = page.locator('[data-arena-actor]')
  await expect(fighters).toHaveCount(4)
  await setArenaBeat(page, 'impact', 'Charlie')
  await setArenaBeat(page, null)
  const [front, back, enemy] = await fighters.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect()
      return { x: box.left + box.width / 2, height: box.height }
    })
  )
  expect(Math.abs(front.x - back.x)).toBeGreaterThan(front.height * 0.25)
  for (const ally of [front, back]) {
    expect(enemy.x - ally.x).toBeGreaterThan(0)
    expect(enemy.x - ally.x).toBeLessThan(ally.height)
  }
})

test('Arena energy shots connect the lanes without moving the shooter', async ({ page }) => {
  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pet-attack&effect=beam&skill-hit'
  )
  const ray = page.locator('.arena-tracer')
  await expect(ray).toHaveCount(1)
  const span = await ray.evaluate((node) => {
    const [animation] = node.getAnimations()
    animation.pause()
    animation.currentTime = 20
    return node.getBoundingClientRect().width / node.parentElement!.clientWidth
  })
  expect(span).toBeGreaterThan(0.3)
  expect(
    await page
      .locator('.fighter-portrait > .combatant-motion')
      .first()
      .evaluate((el) => el.getAnimations().length)
  ).toBe(0)
})

test('Arena skips lane movement with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pet-attack&effect=punch&skill-hit'
  )
  await expect(page.locator('.skill-hit')).toBeVisible()
  expect(
    await page
      .locator('[data-arena-actor] > .combatant-motion')
      .evaluateAll((nodes) => nodes.flatMap((node) => node.getAnimations()).length)
  ).toBe(0)
})

test('raider braces for a blast and reacts on impact', async ({ page }) => {
  for (const [phase, clip] of [
    ['prepare', 'cower'],
    ['impact', 'hitRifle'],
  ] as const) {
    await page.goto(
      `/tests/e2e/fixtures/arena-ring.html?enemy=raider&pet-attack&target=raider%230&effect=blast&phase=${phase}`
    )
    await expect(page.locator('canvas[data-raider="jinx"]')).toHaveAttribute('data-clip', clip)
  }
})

test('arena distinguishes a narrow Gauss slug from a round Assaultron discharge', async ({
  page,
}) => {
  for (const effect of ['gauss', 'discharge']) {
    await page.goto(
      `/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pet-attack&effect=${effect}&phase=prepare`
    )
    const tracer = page.locator(`.arena-tracer--${effect}`)
    const ratio = await tracer.evaluate((node) => node.clientWidth / node.clientHeight)
    if (effect === 'gauss') expect(ratio).toBeGreaterThan(2)
    else expect(ratio).toBeCloseTo(1)
  }
})

test('a plasma bolt travels toward the opponent before the skill hits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(
    '/tests/e2e/fixtures/arena-ring.html?mode=duel&live&pet-attack&effect=pulse&skill-hit&phase=prepare'
  )
  const bolt = page.locator('.arena-tracer')
  await expect(bolt).toHaveCount(1)
  const positions = await bolt.evaluate((node) => {
    const [flight] = node.getAnimations()
    flight.pause()
    return [160, 240].map((time) => {
      flight.currentTime = time
      return node.getBoundingClientRect().x
    })
  })
  expect(positions[1] - positions[0]).toBeGreaterThan(80)
  await expect(page.locator('.combat-body--damaged')).toHaveCount(0)
})

test('a legendary dweller uses the specialist attack through both combat phases', async ({
  page,
}) => {
  for (const phase of ['prepare', 'impact']) {
    await page.goto(
      `/tests/e2e/fixtures/arena-ring.html?legendary&pet-attack&effect=beam&skill-hit&icon=heavy-automatic&phase=${phase}`
    )
    await expect(page.locator('canvas[data-body="Piper"]')).toHaveAttribute(
      'data-clip',
      'attackGatlin'
    )
  }
})
