import { expect, test, type Page } from '@playwright/test'
import {
  FLOOR_UNITS,
  LEFT_SLOT_STARTS,
  RIGHT_SLOT_STARTS,
  SHAFT_X,
} from '@/modules/rooms/models/grid'
import { makeDweller } from '../unit/helpers/dwellerFixtures'
import { json, mockApi, serveStatic, sse } from './support/api'
import { GRID_CONFIG, standardApi, vault } from './support/data'
import { openAs } from './support/session'

// Lab scenes use the built-in residents even when no backend is running.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/dwellers/read_data/', (route) => route.fulfill({ json: [] }))
})

/** The real vault page over a mocked API: a diner with a child, an adult and a behemoth. */
async function openVault(
  page: Page,
  incidents: unknown[] = [],
  livingVault = true,
  exitRequested?: 'assigned' | 'unassigned',
  waiting = 0
) {
  const room = (name: string, coordinate_x: number, coordinate_y: number, size: number) => ({
    id: name.toLowerCase().replaceAll(' ', '-') + coordinate_y,
    name,
    coordinate_x,
    coordinate_y,
    size,
    size_min: Math.min(size, 3),
    vault_id: 'vault-1',
    category: 'production',
    tier: 1,
  })
  const rooms = [
    room('Vault Door', 0, 0, 6),
    room('Elevator', SHAFT_X, 0, 1),
    room('Elevator', SHAFT_X, 1, 1),
    { ...room('Diner', SHAFT_X + 1, 0, 6), ability: 'agility' },
    room('Medbay', 0, 1, 6),
  ]
  const roster = [
    { age_group: 'child', pet: { id: 'c', name: 'Mr. Pebbles' } },
    {
      age_group: 'adult',
      rarity: 'legendary',
      weapon_type: 'gun',
      pet: { id: 'd', name: 'Dogmeat (Fallout 4)' },
    },
    {
      first_name: 'Una',
      last_name: 'Stone',
      visual_attributes: { race: 'super_mutant', state_of_being: 'behemoth' },
    },
  ].map((data, i) =>
    makeDweller({
      ...data,
      id: 'd' + i,
      room_id: exitRequested === 'unassigned' && i === 1 ? null : 'diner0',
      thumbnail_url: '/static/dweller_thumbnails/figure.webp',
    })
  )
  for (let i = 0; i < waiting; i++)
    roster.push(
      makeDweller({
        id: `w${i}`,
        first_name: `Waiter${i}`,
        room_id: null,
        status: 'idle',
        thumbnail_url: '/static/dweller_thumbnails/figure.webp',
      })
    )
  const home = vault({ room_count: rooms.length, dweller_count: roster.length })
  await serveStatic(page)
  await mockApi(
    page,
    [
      ...standardApi({ vaults: [home] }),
      { path: '/api/v1/vaults/vault-1', reply: json(home) },
      {
        path: '/api/v1/game/vaults/vault-1/incidents',
        reply: json({ vault_id: 'vault-1', incident_count: incidents.length, incidents }),
      },
      {
        prefix: '/api/v1/game/vaults/vault-1/incidents/',
        reply: (_route, url) =>
          url.pathname.endsWith('/team')
            ? json([])
            : json(incidents.find((i) => url.pathname.includes((i as { id: string }).id)) ?? {}),
      },
      { prefix: '/api/v1/stream/', reply: sse() },
      { path: '/api/v1/petition/vault/vault-1', reply: json({ cases: [] }) },
      {
        path: '/api/v1/rooms/grid-config/',
        reply: json({
          ...GRID_CONFIG,
          floor_units: FLOOR_UNITS,
          shaft_x: SHAFT_X,
          left_slot_starts: LEFT_SLOT_STARTS,
          right_slot_starts: RIGHT_SLOT_STARTS,
        }),
      },
      { path: '/api/v1/rooms/vault/vault-1/', reply: json(rooms) },
      { path: '/api/v1/dwellers/vault/vault-1/', reply: () => json(roster) },
      {
        path: '/api/v1/dwellers/vault/vault-1/exit-requests',
        reply: json(
          exitRequested
            ? [
                {
                  dweller_id: 'd1',
                  dweller_name: 'Alice Smith',
                  level: 5,
                  happiness: 30,
                  refusal_happiness_penalty: 10,
                },
              ]
            : []
        ),
      },
      {
        path: '/api/v1/dwellers/d1/grant-exit',
        method: 'POST',
        reply: () => {
          roster.splice(1, 1)
          return json({
            dweller_id: 'd1',
            dweller_name: 'Alice Smith',
            granted: true,
            happiness: 30,
          })
        },
      },
      {
        path: '/api/v1/dwellers/w0/move_to/medbay1',
        reply: () => {
          const moved = { ...roster.find((d) => d.id === 'w0')!, room_id: 'medbay1' }
          roster.splice(3, 1, moved)
          return json(moved)
        },
      },
      {
        path: '/api/v1/dwellers/d1/move_to/medbay1',
        reply: json({ ...roster[1], room_id: 'medbay1' }),
      },
      {
        path: '/api/v1/storage/vault/vault-1/items',
        reply: json({ weapons: [], outfits: [], items: [], junk: [], pets: [] }),
      },
    ],
    { fallback: 'array' }
  )
  // The changelog opens on a timer for a player with no last-seen version, over the grid.
  await page.addInitScript((living) => {
    localStorage.setItem('fallout_changelog_last_seen', '999.0.0')
    if (!living) localStorage.setItem('visual-effects:living-vault-choice', 'false')
  }, livingVault)
  await openAs(page, '/vault/vault-1', {
    token: 'deterministic-e2e-token',
    settle: false,
  })
}

for (const placement of ['assigned', 'unassigned'] as const) {
  test(`granting an exit walks the ${placement} dweller and dog out of the vault`, async ({
    page,
  }) => {
    // From the entrance it is only a few steps: slow them down enough to watch.
    if (placement === 'unassigned')
      await page.addInitScript(() =>
        localStorage.setItem('visual-effects:living-vault-pace', '0.2')
      )
    await openVault(page, [], true, placement)
    await expect(page.locator('[data-vault-door]')).toBeAttached()
    const adult = page.locator('[data-dweller-id="d1"]')
    await expect(adult.locator('canvas[data-body]')).toBeAttached()
    await expect(adult.locator('canvas[data-pet]')).toBeAttached()
    await page.getByRole('button', { name: 'Let Them Go' }).click()
    const ghost = page.locator('[data-vault-scene] > div > [inert].walking')
    await expect(ghost.locator('canvas[data-body]')).toHaveAttribute('data-clip', 'walkEvict')
    await expect(ghost.locator('canvas[data-pet]')).toHaveAttribute('data-clip', 'Walk')
    await expect(ghost.locator('canvas[data-body]')).toBeVisible()
    await expect(ghost.locator('canvas[data-pet]')).toBeVisible()
    await expect(
      ghost.locator('.portrait-clip-all, .dweller-pet').filter({ visible: true })
    ).toHaveCount(0)
    await expect(ghost).toHaveCount(0, { timeout: 10000 })
    await expect(adult).toHaveCount(0)
  })
}

test('someone waiting outside is dragged from the entrance into a room', async ({ page }) => {
  await openVault(page, [], true, undefined, 7)
  const entrance = page.getByRole('region', { name: 'Vault entrance' })
  await expect(entrance.locator('[data-dweller-id]')).toHaveCount(5)
  const [waiter, worker] = await Promise.all(
    ['w0', 'd1'].map((id) =>
      page.locator(`[data-dweller-id="${id}"]`).evaluate((el) => el.offsetHeight)
    )
  )
  await entrance.locator('[data-dweller-id="w0"]').focus()
  await expect(page.getByRole('tooltip')).toContainText('Waiting outside')
  // Cells round their share of the row, so allow the odd pixel.
  expect(Math.abs(waiter! - worker!)).toBeLessThanOrEqual(1)

  await entrance.getByRole('button', { name: '7 waiting' }).click()
  await expect(page.locator('.dweller-card')).toHaveCount(7)
  await entrance.getByRole('button', { name: '7 waiting' }).click()
  await expect(page.locator('.dweller-card')).toHaveCount(0)

  await entrance.locator('[data-dweller-id="w0"]').dragTo(page.locator('.built-room').last())
  await expect(page.locator('[data-vault-scene] > div > [inert].walking')).toBeVisible()
  await expect(entrance.getByRole('button', { name: '6 waiting' })).toBeVisible()
  await expect(page.locator('.built-room').last().locator('[data-dweller-id="w0"]')).toBeAttached()
})

test('the actual vault starts with scaled figures and routes a move through the lift', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await openVault(page)
  await expect(page.locator('[data-vault-door] svg')).toBeVisible()
  const figure = (i: number) => page.locator(`[data-dweller-id="d${i}"]`)
  const [child, adult, mutant] = await Promise.all(
    [0, 1, 2].map((i) => figure(i).evaluate((el) => el.offsetHeight))
  )
  expect(child! / adult!).toBeCloseTo(0.6, 1)
  expect(mutant! / adult!).toBeCloseTo(1.3, 1)
  const dog = figure(1).locator('canvas[data-pet="dog"]')
  await expect(figure(0).locator('canvas[data-pet="cat"]')).toBeVisible()
  await expect(figure(1).locator('canvas[data-body]')).toBeVisible()
  await expect(page.locator('canvas[data-weapon]')).toHaveCount(0)
  await expect(figure(2).locator('canvas[data-body="supermutant-female-behemoth"]')).toBeVisible()
  await expect(dog).toBeVisible()
  const petFrame = () => dog.evaluate((el: HTMLCanvasElement) => el.toDataURL())
  const initial = await petFrame()
  await expect.poll(petFrame).not.toBe(initial)
  const desktop = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  const fits = await page.locator('.room-grid [data-dweller-id]').evaluateAll((avatars) =>
    avatars.every((el) => {
      const box = el.getBoundingClientRect()
      const roomBox = el.closest('.room-content')!.getBoundingClientRect()
      return (
        box.width > 0 &&
        box.left >= roomBox.left &&
        box.right <= roomBox.right &&
        box.bottom <= roomBox.bottom
      )
    })
  )
  expect(fits).toBe(true)
  await page.setViewportSize(desktop)
  await figure(1).press('Enter')
  await page.getByRole('heading', { name: 'Medbay' }).click()
  const ghost = page.locator('[data-vault-scene] > div > [inert].walking')
  await expect(ghost).toBeVisible()
  await expect(ghost.locator('canvas[data-body]')).toHaveAttribute('data-clip', 'run')
  await expect(ghost.locator('canvas[data-pet]')).toHaveAttribute('data-clip', 'Run')
  const ride = await ghost.evaluate((el) => {
    const shaft = document.querySelector('[data-shaft]')!.getBoundingClientRect()
    // The copy sits at scene coordinates; shift it back to the viewport to meet the shaft.
    const scene = el.closest<HTMLElement>('[data-vault-scene]')!
    const left =
      Number.parseFloat(el.style.left) +
      scene.getBoundingClientRect().left +
      scene.clientLeft -
      scene.scrollLeft
    const frames = el
      .getAnimations()
      .flatMap((animation) => (animation.effect as KeyframeEffect).getKeyframes())
      .filter((frame) => frame.transform)
    const atLift = frames.slice(1, 3).map((frame) => new DOMMatrix(String(frame.transform)))
    return atLift.map((matrix) => ({
      x: left + el.offsetWidth / 2 + matrix.m41 - shaft.left - shaft.width / 2,
      y: matrix.m42,
    }))
  })
  expect(ride).toHaveLength(2)
  expect(Math.abs(ride[0]!.x)).toBeLessThan(1)
  expect(Math.abs(ride[1]!.x)).toBeLessThan(1)
  expect(ride[1]!.y).toBeGreaterThan(ride[0]!.y)
  // The rider is hidden in the car; a lamp in each passed shaft marks it instead.
  await expect(page.locator('[data-vault-scene] > div > span.bg-warning')).toHaveCount(2)
  // The selection banner inside the scene collapses as the move starts, lifting the rooms
  // under the walk; the copy still hands over exactly where the real figure stands.
  const handover = await ghost.evaluate(
    (el) =>
      new Promise<number[]>((resolve) => {
        let last = 0
        const tick = () => {
          if (el.isConnected) {
            last = el.getBoundingClientRect().bottom
            requestAnimationFrame(tick)
            return
          }
          resolve([
            last,
            document.querySelector('[data-dweller-id="d1"]')!.getBoundingClientRect().bottom,
          ])
        }
        tick()
      })
  )
  expect(Math.abs(handover[0]! - handover[1]!)).toBeLessThan(3)
  await expect(figure(1)).toBeVisible()
  expect(errors).toEqual([])
})

test('a refused move puts the dweller straight back without a walk home', async ({ page }) => {
  await openVault(page)
  let refuse!: () => void
  const refused = new Promise<void>((resolve) => (refuse = resolve))
  await page.route('**/api/v1/dwellers/d1/move_to/medbay1', async (route) => {
    await refused
    await route.fulfill({ status: 400, json: { detail: 'Room is not available' } })
  })
  const figure = page.locator('[data-dweller-id="d1"]')
  const ghost = page.locator('[data-vault-scene] > div > [inert].walking')
  await figure.press('Enter')
  await page.getByRole('heading', { name: 'Medbay' }).click()
  await expect(ghost).toBeVisible()
  // Count every walking copy added from here on, however briefly it lives.
  await page.evaluate(() => {
    document.body.dataset.walks = '0'
    new MutationObserver((records) => {
      const added = records
        .flatMap((record) => [...record.addedNodes])
        .filter((node) => node instanceof HTMLElement && node.querySelector(':scope > [inert]'))
      document.body.dataset.walks = String(Number(document.body.dataset.walks) + added.length)
    }).observe(document.querySelector('[data-vault-scene]')!, { childList: true })
  })
  refuse()
  await expect(page.locator('section, .room-content').filter({ has: figure }).first()).toBeVisible()
  await expect(ghost).toHaveCount(0)
  await expect(figure).toHaveCSS('visibility', 'visible')
  await expect(page.locator('body')).toHaveAttribute('data-walks', '0')
})

const raid = {
  id: 'raid-1',
  vault_id: 'vault-1',
  room_id: 'diner0',
  room_name: 'Diner',
  type: 'raider_attack',
  status: 'active',
  difficulty: 6,
  start_time: '2026-12-16T00:00:00Z',
  end_time: null,
  duration: 600,
  elapsed_time: 30,
  damage_dealt: 0,
  enemies_defeated: 0,
  loot: null,
  unclaimed_loot: [],
  rooms_affected: ['diner0'],
  spread_count: 0,
  family: 'intrusion',
  objective: 'defeat',
  progress: { current: 0, target: 2, label: 'Enemies defeated' },
  risk: { kind: 'intrusion', rooms_affected: 1 },
  response: { label: 'Respond to active incidents' },
  events: [],
  created_at: '2026-12-16T00:00:00Z',
  updated_at: '2026-12-16T00:00:00Z',
}

test('door attackers cross the entrance before they reach the vault door', async ({ page }) => {
  await openVault(page, [{ ...raid, room_id: 'vault-door0', rooms_affected: ['vault-door0'] }])
  const runs = () =>
    page.evaluate(() =>
      Object.fromEntries(
        document.getAnimations().flatMap((animation) => {
          const target = (animation.effect as KeyframeEffect).target
          if (!target?.matches('.pack')) return []
          const { delay, activeDuration } = animation.effect!.getComputedTiming()
          const where = target.closest('[data-vault-entrance]') ? 'outside' : 'inside'
          return [[where, { start: delay, end: Number(delay) + Number(activeDuration) }]]
        })
      )
    )
  await expect.poll(async () => Object.keys(await runs()).sort()).toEqual(['inside', 'outside'])
  const { inside, outside } = await runs()
  expect(outside!.start).toBe(0)
  expect(inside!.start).toBe(outside!.end)
})

test('an upgraded vault door holds the attack outside, then lets the fight begin', async ({
  page,
}) => {
  const start_time = new Date(Date.now() + 20_000).toISOString()
  await openVault(page, [
    { ...raid, start_time, room_id: 'vault-door0', rooms_affected: ['vault-door0'] },
  ])
  const badge = page.locator('.incident-badge-label')
  await expect(badge).toHaveText(/^HOLDS \d+s$/)
  await expect(page.locator('[data-vault-entrance] .raid.holding')).toBeAttached()
  await expect(page.locator('.built-room .invader')).toHaveCount(0)
  await page.locator('.incident-badge').click()
  await expect(page.getByText('The vault door is holding.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(badge).toHaveText('FIGHT', { timeout: 20_000 })
  await expect(page.locator('.built-room .invader')).toHaveCount(2)
})

test('raiders stand in the raided room at a dweller-relative size and the residents fight', async ({
  page,
}) => {
  await openVault(page, [raid])
  const diner = page
    .locator('.room-dwellers')
    .filter({ has: page.locator('[data-dweller-id="d1"]') })
  await expect(diner).toHaveAttribute('data-scene', 'fight')
  await expect(diner.locator('[data-pet="dog"]')).toHaveAttribute('data-clip', 'Fight_Attack')
  const defender = diner.locator('[data-dweller-id="d1"] [data-body]')
  await expect(defender).toHaveAttribute('data-weapon', 'pistol')
  await expect(defender).toHaveAttribute('data-clip', 'attackGun')
  const raiders = diner.locator('.invader')
  await expect(raiders).toHaveCount(2)
  await expect(raiders.locator('canvas[data-raider]')).toHaveCount(2)
  await expect(raiders.locator('canvas[data-raider]').first()).toBeVisible()
  await expect(raiders.locator('canvas[data-raider]').first()).toHaveAttribute(
    'data-clip',
    /^attack/
  )
  // Invaders retain the door scale as they enter a room with larger workers.
  const roomHeight = await diner.evaluate((el) => el.clientHeight)
  const adult = await page.locator('[data-dweller-id="d1"]').evaluate((el) => el.offsetHeight)
  const raider = await raiders.first().evaluate((el) => el.offsetHeight)
  expect(Math.abs(raider - roomHeight * 0.446)).toBeLessThan(1)
  expect(Math.abs(adult - roomHeight * 0.552)).toBeLessThan(1)
  await expect(
    page.getByRole('button', { name: 'Fight raider attack in Diner', exact: true })
  ).toBeVisible()
})

test('with the living vault off a raided room keeps only its badge', async ({ page }) => {
  await openVault(page, [raid], false)
  await expect(page.locator('.dweller-pet')).toHaveCount(2)
  await expect(page.locator('.dweller-avatar canvas')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Fight raider attack in Diner', exact: true })
  ).toBeVisible()
  await expect(page.locator('.incident-life')).toHaveCount(0)
  await expect(page.locator('[data-scene="fight"]')).toHaveCount(0)
})

test('reduced motion keeps the assigned pets and portraits without loading rigs', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openVault(page)
  await expect(page.locator('.dweller-pet')).toHaveCount(2)
  await expect(page.locator('.dweller-avatar canvas')).toHaveCount(0)
  await expect(page.locator('.dweller-avatar img')).toHaveCount(3)
})

test('the dev lab plays the resident and pet clips and preserves incident outcomes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1100 })
  await page.goto('/dev/living-vault')
  const body = page.locator('canvas[data-body="piper"]')
  const dog = page.locator('canvas[data-pet="dog"]')
  const effects = page.locator('canvas.room-effects')
  const figure = page.locator('[data-dweller-id="lab-8"] .dweller-figure')
  await expect(body).toBeVisible()
  await expect(page.locator('canvas[data-pet="cat"]')).toBeVisible()
  await expect(dog).toBeVisible()
  const petHeight = (pet: typeof dog) =>
    pet.evaluate((el) => el.clientHeight / el.closest('.dweller-avatar')!.clientHeight)
  expect(await petHeight(dog)).toBeCloseTo(0.65, 1)
  expect(await petHeight(page.locator('canvas[data-pet="cat"]'))).toBeCloseTo(0.34, 1)
  await expect(figure).toHaveCSS('animation-name', /^dweller-face/)
  await expect(dog).toHaveCSS('animation-name', 'none')
  const petFrame = () => dog.evaluate((el: HTMLCanvasElement) => el.toDataURL())
  const initial = await petFrame()
  await expect.poll(petFrame).not.toBe(initial)
  for (const [button, animation] of [
    ['Resolve', 'cheer'],
    ['Fail', 'slump'],
  ] as const) {
    await page.getByRole('button', { name: 'raider attack', exact: true }).click()
    await expect(dog).toHaveAttribute('data-clip', 'Fight_Attack')
    expect(await petHeight(dog)).toBeCloseTo(0.65, 1)
    await expect(body).toHaveAttribute('data-clip', 'attackInstitutePistol')
    await expect(body).toHaveAttribute('data-expression', 'normal')
    if (button === 'Resolve') {
      await page.waitForFunction(() => {
        const layer = document.querySelector<HTMLCanvasElement>('canvas.room-effects')
        const ctx = layer?.getContext('2d')
        if (!ctx || !layer) return false
        // The energy shot paints red before the defender takes a hit.
        const pixels = ctx.getImageData(0, 0, layer.width, layer.height).data
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i]! > 200 && pixels[i + 1]! < 70 && pixels[i + 3]! > 150) return true
        return false
      })
      // Recoil moves away from the defenders relative to the centered artwork.
      const recoil = await page.waitForFunction(() => {
        const art = document.querySelector('.invader.hit .invader-art')
        if (!art) return false
        const offset = parseFloat(getComputedStyle(art).translate)
        return offset !== -50 && offset
      })
      expect(await recoil.jsonValue()).toBeLessThan(-50)
      const raiders = page.locator('.invader canvas[data-raider]')
      await expect(raiders.first()).toHaveAttribute('data-clip', /^attack/)
      await expect(body).toHaveAttribute('data-clip', 'hitInstitutePistol')
      await expect(dog).toHaveAttribute('data-clip', 'Fight_Stand')
      const centre = (el: Element) => {
        const box = el.getBoundingClientRect()
        return box.left + box.width / 2
      }
      const front = await page.locator('.invader').first().evaluate(centre)
      await page.getByRole('button', { name: 'Defeat one' }).click()
      await expect(page.locator('.invader.down')).toHaveCount(1)
      await expect
        .poll(async () =>
          Math.abs((await page.locator('.invader').last().evaluate(centre)) - front)
        )
        .toBeLessThan(2)
      await expect(raiders.last()).toHaveAttribute('data-clip', /^attack/)
    }
    await page.getByRole('button', { name: button, exact: true }).click()
    await expect(effects).toHaveCount(0)
    await expect(figure).toHaveCSS('animation-name', new RegExp(animation), { timeout: 1200 })
  }
})

test('the dev lab uses both run clips during a room transfer', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1100 })
  await page.goto('/dev/living-vault')
  await expect(page.locator('canvas[data-body="amata"]')).toBeVisible()
  await page.getByRole('combobox', { name: 'Dweller', exact: true }).click()
  await page.getByRole('option', { name: /Amata/ }).click()
  // Clear the source marker in the same frame so a clone alone cannot pass.
  await page.getByRole('button', { name: 'Move to room' }).evaluate((button) => {
    document.querySelector('canvas[data-body="amata"]')!.removeAttribute('data-expression')
    if (button instanceof HTMLButtonElement) button.click()
  })
  const ghost = page.locator('[data-vault-scene] [inert].walking')
  await expect(ghost.locator('canvas[data-body]')).toHaveAttribute('data-clip', 'run')
  await expect(ghost.locator('canvas[data-pet]')).toHaveAttribute('data-clip', 'Run')
  await expect(ghost.locator('canvas[data-body]')).toHaveAttribute('data-expression', 'smile')
})

test('room wander and room travel keep the pet beside its owner in both directions', async ({
  page,
}) => {
  await openVault(page)
  const avatar = page.locator('[data-dweller-id="d1"]')
  const figure = avatar.locator('.dweller-figure')
  const pet = figure.locator('canvas[data-pet="dog"]')
  await expect(pet).toBeVisible()
  await expect(pet).toHaveCSS('animation-name', 'none')
  await expect
    .poll(() =>
      figure.evaluate((el) => {
        const scale = getComputedStyle(el).scale
        const box = el.closest<HTMLElement>('[data-dweller-id]')!.getBoundingClientRect()
        const petBox = el.querySelector('canvas[data-pet]')!.getBoundingClientRect()
        const petCenter = petBox.left + petBox.width / 2
        const ownerCenter = box.left + box.width / 2
        const x = Number(scale.split(' ')[0])
        return x < 0 ? petCenter - ownerCenter : ownerCenter - petCenter
      })
    )
    .toBeGreaterThan(0)
  await avatar.press('Enter')
  await page.getByRole('heading', { name: 'Medbay' }).click()
  const ghost = page.locator('[data-vault-scene] > div > [inert].walking')
  await expect(ghost).toBeVisible()
  const ghostFigure = ghost.locator('.dweller-figure')
  const mirrored = await ghostFigure.evaluate((el) =>
    el
      .getAnimations()
      .some((animation) =>
        (animation.effect as KeyframeEffect)
          .getKeyframes()
          .some((frame) => typeof frame.scale === 'string' && frame.scale.includes('-1'))
      )
  )
  expect(mirrored).toBe(true)
  expect(
    await ghost.locator('canvas[data-pet="dog"]').evaluate((el) => el.getAnimations().length)
  ).toBe(0)
  await expect(avatar).toBeVisible()
  await expect
    .poll(() =>
      avatar.evaluate((el) => {
        const wander = el
          .getAnimations()
          .find((animation) => (animation as CSSAnimation).animationName.includes('dweller-wander'))
        const figureEl = el.querySelector<HTMLElement>('.dweller-figure')!
        const face = (figureEl.getAnimations()[0] as CSSAnimation | undefined)?.animationName
        if (!wander || !face?.includes('dweller-face')) return false
        const wanderProgress = wander.effect?.getComputedTiming().progress ?? 0
        const faceProgress = figureEl.getAnimations()[0]!.effect?.getComputedTiming().progress ?? 0
        return Math.abs(wanderProgress - faceProgress) < 0.03
      })
    )
    .toBe(true)
})

test('room motion keeps playing when the transfer scene is unavailable', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1100 })
  await page.goto('/dev/living-vault')
  await page
    .locator('[data-vault-scene]')
    .evaluate((scene) => scene.removeAttribute('data-vault-scene'))
  await page.getByRole('button', { name: 'Move to room' }).click()
  const resident = page
    .locator('section')
    .filter({ hasText: 'Medbay' })
    .locator('[data-dweller-id="lab-0"]')
  await expect(resident).toBeVisible()
  await expect
    .poll(() =>
      resident.evaluate((el) =>
        el.getAnimations().some((animation) => animation.playState === 'running')
      )
    )
    .toBe(true)
})

test('the vault grid renders APK scenes with residents on the floor baseline', async ({ page }) => {
  await openVault(page)
  const diner = page.locator('.room-grid .built-room').filter({ hasText: 'Diner' }).first()
  const image = diner.locator('.room-background-image')
  await expect(image).toHaveAttribute('src', /^\/assets\/room-grid\/.+\.webp$/)
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth))
    .toBeGreaterThan(0)
  await expect(image).toHaveCSS('filter', /saturate.*brightness/)
  const geometry = await diner.evaluate((room) => {
    const image = room.querySelector<HTMLImageElement>('.room-background-image')!
    const avatar = room.querySelector('.dweller-avatar')!
    const imageBox = image.getBoundingClientRect()
    const scale = Math.max(
      imageBox.width / image.naturalWidth,
      imageBox.height / image.naturalHeight
    )
    const drawnHeight = image.naturalHeight * scale
    const top = imageBox.top + (imageBox.height - drawnHeight) / 2
    // The extracted APK scenes put the front floor edge at row 371/400 (77/83).
    const floor = top + drawnHeight * (371 / 400)
    return { gap: avatar.getBoundingClientRect().bottom - floor }
  })
  expect(Math.abs(geometry.gap)).toBeLessThan(1)
})

test('the lift doors part at both floors of a ride and shut again', async ({ page }) => {
  await openVault(page)
  const doors = page.locator('[data-shaft] [data-elevator-doors]')
  await expect(doors).toHaveCount(2)
  const shift = () =>
    doors.evaluateAll((strips) =>
      strips.map((strip) => new DOMMatrix(getComputedStyle(strip).transform).e)
    )
  expect(await shift()).toEqual([0, 0])
  await page.locator('[data-dweller-id="d1"]').press('Enter')
  await page.getByRole('heading', { name: 'Medbay' }).click()
  for (const floor of [0, 1])
    await expect.poll(async () => (await shift())[floor], { intervals: [40] }).toBeLessThan(-100)
  await expect.poll(shift).toEqual([0, 0])
})

test('a second rider does not shut the lift doors on the first', async ({ page }) => {
  await page.goto('/dev/living-vault')
  const strips = page.locator('[data-elevator-doors]')
  await expect(strips).toHaveCount(4)
  const move = page.getByRole('button', { name: 'Room-seeking burst' })
  await move.click()
  // Every door follows one clock, however many riders share it.
  await expect
    .poll(() => strips.evaluateAll((all) => all.map((el) => el.getAnimations().length)), {
      intervals: [50],
    })
    .toContain(1)
  await move.click()
  const counts = await strips.evaluateAll((all) => all.map((el) => el.getAnimations().length))
  expect(Math.max(...counts)).toBe(1)
})

test('the debug route stays aligned with the vault when the page scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 800 })
  await page.goto('/dev/living-vault')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByRole('switch', { name: 'Debug routes' }).click()
  await page.getByRole('button', { name: 'Move to room' }).click()
  const line = page.locator('polyline[stroke-dasharray="6 3"]')
  const offset = () =>
    line.evaluate((el) => {
      const scene = document.querySelector('[data-vault-scene]')!
      return el.getBoundingClientRect().top - scene.getBoundingClientRect().top
    })
  const before = await offset()
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  expect(await offset()).toBeCloseTo(before)
})

test('a dweller keeps their size and lands on the floor of a narrower room', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 990 })
  await page.goto('/dev/living-vault')
  await page.getByRole('combobox', { name: 'Dweller', exact: true }).click()
  await page.getByRole('option', { name: /Amata/ }).click()
  await page.getByRole('combobox', { name: 'Destination' }).click()
  await page.getByRole('option', { name: 'Storage', exact: true }).click()
  await page.getByRole('button', { name: 'Move to room' }).click()
  const landing = await page.locator('[data-vault-scene] [inert].walking').evaluate((ghost) => {
    const destination = document.querySelector('.arriving')!.getBoundingClientRect()
    // Seek to just before the copy hands over to the room avatar.
    for (const animation of ghost.getAnimations()) {
      animation.pause()
      animation.currentTime = animation.effect!.getComputedTiming().endTime - 0.1
    }
    const box = ghost.getBoundingClientRect()
    return {
      resized: ghost.offsetHeight - destination.height,
      dx: box.left + box.width / 2 - destination.left - destination.width / 2,
      dy: box.bottom - destination.bottom,
    }
  })
  expect(Math.abs(landing.resized)).toBeLessThan(1)
  expect(Math.abs(landing.dy)).toBeLessThan(1)
  expect(Math.abs(landing.dx)).toBeLessThan(1)
})

test('keeps a trailing pet inside a narrow Storage room', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1100 })
  await page.goto('/dev/living-vault')
  const avatar = page.locator('[data-dweller-id="lab-8"]')
  await expect(avatar.locator('canvas[data-pet]')).toBeVisible()
  await page.getByRole('combobox', { name: 'Dweller', exact: true }).click()
  await page.getByRole('option', { name: /Piper/ }).click()
  await page.getByRole('combobox', { name: 'Destination', exact: true }).click()
  await page.getByRole('option', { name: 'Storage', exact: true }).click()
  await page.getByRole('button', { name: 'Move to room' }).click()
  await expect
    .poll(
      () =>
        avatar.evaluate(
          (el) =>
            !el.matches('.arriving') && !!el.closest('section')?.textContent?.includes('Storage')
        ),
      { timeout: 12000 }
    )
    .toBe(true)
  await expect(avatar.locator('canvas[data-pet]')).toBeVisible()
  await expect(avatar.locator('canvas[data-body]')).toBeVisible()
  await expect
    .poll(
      () =>
        avatar.evaluate((el) => {
          const pet = el.querySelector<HTMLCanvasElement>('canvas[data-pet]')
          const body = el.querySelector<HTMLCanvasElement>('canvas[data-body]')
          const petBox = pet?.getBoundingClientRect()
          const bodyBox = body?.getBoundingClientRect()
          return (
            !!pet &&
            !!body &&
            !!petBox &&
            !!bodyBox &&
            petBox.width > 0 &&
            bodyBox.width > 0 &&
            getComputedStyle(pet).visibility !== 'hidden' &&
            getComputedStyle(body).visibility !== 'hidden' &&
            !!pet.dataset.clip &&
            !!body.dataset.clip
          )
        }),
      { timeout: 8000 }
    )
    .toBe(true)
  const result = await avatar.evaluate(async (el) => {
    const room = el.closest('section')!
    let gapLeft = Infinity
    let gapRight = Infinity
    let maxWalk = 0
    let span = 0
    let samples = 0
    const end = performance.now() + 4500
    while (performance.now() < end) {
      const pet = el.querySelector<HTMLCanvasElement>('canvas[data-pet]')
      const body = el.querySelector<HTMLCanvasElement>('canvas[data-body]')
      if (!pet?.isConnected || !body?.isConnected) {
        throw new Error('Piper and her pet canvases must stay mounted in Storage')
      }
      const petBox = pet.getBoundingClientRect()
      const bodyBox = body.getBoundingClientRect()
      if (
        petBox.width === 0 ||
        bodyBox.width === 0 ||
        getComputedStyle(pet).visibility === 'hidden' ||
        getComputedStyle(body).visibility === 'hidden' ||
        !pet.dataset.clip ||
        !body.dataset.clip
      ) {
        throw new Error('Piper and her pet canvases must stay visible and initialized in Storage')
      }
      const roomBox = room.getBoundingClientRect()
      gapLeft = Math.min(gapLeft, petBox.left - (roomBox.left + 1))
      gapRight = Math.min(gapRight, roomBox.right - 1 - petBox.right)
      if (body.dataset.clip.startsWith('walk')) maxWalk++
      span = Math.max(span, Math.abs(parseFloat(el.style.getPropertyValue('--wander-span')) || 0))
      samples++
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return { gapLeft, gapRight, maxWalk, span, samples }
  })
  expect(result.samples).toBeGreaterThan(0)
  expect(result.gapLeft).toBeGreaterThanOrEqual(0)
  expect(result.gapRight).toBeGreaterThanOrEqual(0)
  expect(result.maxWalk).toBe(0)
  expect(result.span).toBeLessThanOrEqual(1)
})

test('room routines share the walk clock and yield to fire response', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1450 })
  await page.goto('/dev/living-vault')
  const actor = (name: string) => page.locator(`canvas[data-body="${name}"]`)
  await expect(actor('betty')).toBeVisible()
  const seek = (cycle: number) =>
    page.locator('.dweller-avatar').evaluateAll((avatars, position) => {
      for (const avatar of avatars) {
        for (const animation of avatar.getAnimations({ subtree: true })) {
          // Remove the seeded delay before seeking. Negative currentTime
          // can otherwise put a late starter before its first iteration.
          animation.effect!.updateTiming({ delay: 0 })
          const { duration } = animation.effect!.getTiming()
          animation.playbackRate = 0
          animation.currentTime = Number(duration) * position
        }
      }
    }, cycle)
  await seek(0.4)
  await expect(actor('betty')).toHaveAttribute('data-expression', 'normal')
  await expect(actor('betty')).toHaveAttribute('data-clip', 'workComputer')
  await expect(actor('maximus')).toHaveAttribute('data-clip', 'workSitUps')
  await expect(actor('ma june')).toHaveAttribute('data-clip', 'workCleaning')
  await expect(actor('moira brown')).toHaveAttribute('data-clip', 'workInventory')
  await expect(actor('three dog')).toHaveAttribute('data-clip', 'workSitWriting')
  await expect(actor('butch')).toHaveAttribute('data-clip', 'workHatch')
  await expect(actor('norm')).toHaveAttribute('data-clip', 'workComputer')
  await expect(actor('chet')).toHaveAttribute('data-clip', 'workInventory')
  await expect(actor('amata')).toHaveAttribute('data-clip', 'talk')
  await expect(actor('james')).toHaveAttribute('data-clip', 'idle')
  const dog = page.locator('canvas[data-pet="dog"]')
  await expect(dog).toHaveAttribute('data-clip', 'Idle04')
  await seek(0.6)
  await expect(actor('amata')).toHaveAttribute('data-clip', 'idle')
  await expect(actor('james')).toHaveAttribute('data-clip', 'talk')
  const route = () =>
    actor('piper').evaluate((canvas) =>
      getComputedStyle(canvas.closest('.dweller-avatar')!).getPropertyValue('--wander-span')
    )
  const initialRoute = await route()
  await expect(page.locator('.work-panel')).toHaveCount(0)
  await seek(0.8)
  await expect(actor('amata')).toHaveAttribute('data-clip', 'walkHappy')
  await expect(page.locator('canvas[data-pet="cat"]')).toHaveAttribute('data-clip', 'Walk')
  expect(await route()).toBe(initialRoute)
  await seek(1.4)
  await expect(actor('betty')).toHaveAttribute('data-clip', 'workComputer')
  await expect(actor('amata')).toHaveAttribute('data-clip', 'talk')
  await expect(dog).toHaveAttribute('data-clip', 'Idle05')
  await seek(3.4)
  await expect(actor('james')).toHaveAttribute('data-clip', 'idle')
  await page.getByRole('button', { name: 'fire', exact: true }).click()
  await expect(page.locator('canvas.room-effects')).toHaveCount(0)
  await expect(actor('piper')).toHaveAttribute('data-clip', 'extinguish')
  await expect(actor('piper')).toHaveAttribute('data-expression', 'sad')
  await expect(dog).toHaveAttribute('data-clip', 'Stand_Sad')
  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(actor('piper')).toHaveAttribute('data-clip', 'victory')
  await expect(actor('piper')).toHaveAttribute('data-expression', 'smile')
  await page.getByRole('button', { name: 'Tier 3' }).click()
  await expect(page.getByRole('button', { name: 'Tier 3', pressed: true })).toBeVisible()
  await expect.poll(route).not.toBe(initialRoute)
  await expect(page.locator('.work-panel')).toHaveCount(0)
})

for (const [incident, key] of [
  ['radroach infestation', 'radroach'],
  ['mole rat attack', 'mole-rat'],
  ['feral ghoul attack', 'feral-ghoul'],
  ['deathclaw attack', 'deathclaw'],
] as const) {
  test(`${key} keeps clear of the defender until it strikes`, async ({ page }) => {
    await serveStatic(page, { map: { [key]: `creature_images/assembled/${key}.webp` } })
    await page.setViewportSize({ width: 1500, height: 1100 })
    await page.goto('/dev/living-vault')
    const left = key === 'feral-ghoul' || key === 'mole-rat'
    if (left) {
      await page.getByLabel('Incident room').click()
      await page.getByRole('option', { name: 'Living Quarters' }).click()
    }
    await page.getByRole('button', { name: incident, exact: true }).click()
    const room = page.locator('[data-intrusion]')
    const defender = room.locator('[data-defender="0"]')
    const foe = room.locator('.invader-art[data-creature]').first()
    await expect(foe).toBeVisible()
    // Burrowers surface in place instead of also sliding in from the room edge.
    if (key === 'mole-rat' || key === 'radroach') {
      await expect(room.locator('.pack')).toHaveCSS('animation-name', 'none')
    }
    await expect(defender.locator('[data-body]')).toHaveAttribute('data-clip', /^attack/)
    const resident = await defender.boundingBox()
    const clearance = async () => {
      const art = await foe.boundingBox()
      return left ? resident!.x - art!.x - art!.width : art!.x - resident!.x - resident!.width
    }
    expect(await clearance()).toBeGreaterThan(0)
    await expect.poll(clearance, { intervals: [30] }).toBeLessThan(0)
    await expect.poll(clearance, { intervals: [30] }).toBeGreaterThan(0)
  })
}

test('mole rats stand on the room floor once they have surfaced', async ({ page }) => {
  await page.goto('/dev/living-vault')
  await page.getByRole('button', { name: 'mole rat attack', exact: true }).click()
  const rat = page.locator('.invader-art canvas[data-creature="mole-rat"]').first()
  // Actors only animate on screen, and this lab room can sit below the fold.
  await rat.scrollIntoViewIfNeeded()
  await expect(rat).toHaveAttribute('data-clip', /idle|attack/i, { timeout: 15000 })
  const sunk = await rat.evaluate(
    (canvas) =>
      canvas.getBoundingClientRect().bottom - canvas.parentElement!.getBoundingClientRect().bottom
  )
  expect(sunk).toBeLessThan(2)
})

test('the insect gait follows the lab playback controls', async ({ page }) => {
  await page.goto('/dev/living-vault')
  await page.getByRole('button', { name: 'radroach infestation' }).click()
  const legs = page.locator('svg[data-creature]').first().locator('[data-leg]')
  await expect(legs).toHaveCount(6)
  const moving = () =>
    legs.evaluateAll(
      (nodes) =>
        nodes.filter((leg) => leg.getAnimations().some((a) => a.playState === 'running')).length
    )
  await expect.poll(moving).toBe(6)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(moving).toBe(0)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(moving).toBe(6)
})

test('room details preserve grid workstation directions, heights and worker actions', async ({
  page,
}) => {
  // Wide enough for the diner's workers to reach stations on both sides.
  await page.setViewportSize({ width: 1420, height: 720 })
  await openVault(page)
  const room = page.locator('.room-content').filter({ hasText: 'Diner' }).first()
  const grid = room.locator('[data-dweller-id]')
  await expect(room.locator('canvas[data-body]:visible')).toHaveCount(3, { timeout: 15000 })
  await grid.nth(1).focus()
  await expect(page.getByRole('tooltip')).toContainText('Cooking')
  const work = await grid.evaluateAll((avatars) =>
    avatars.map((el) => ({
      ratio: el.clientHeight / el.parentElement!.clientHeight,
      height: el.getBoundingClientRect().height,
      face: Number(getComputedStyle(el).getPropertyValue('--wander-face')),
    }))
  )
  expect(work.some((w) => w.face < 0)).toBe(true)
  // Grid and details share the larger worker height when space permits.
  expect(work[1]!.ratio).toBeCloseTo(0.552, 2)
  await room.click({ position: { x: 10, y: 10 } })
  const actors = page.locator('.room-image-frame canvas[data-body]:visible')
  await expect(actors).toHaveCount(3, { timeout: 15000 })
  const workerButton = page.locator('.room-image-frame .scene-dweller').nth(1)
  await workerButton.focus()
  await expect(page.getByRole('tooltip')).toContainText('Cooking')
  await workerButton.blur()
  // Weapon and pose padding changes the canvas transform, not the figure's standing height.
  const detail = await actors.evaluateAll((nodes) =>
    nodes.map((el) => ({
      ratio: el.clientHeight / el.closest('.room-image-frame')!.clientHeight,
      height: el.clientHeight,
      face: Number(getComputedStyle(el).getPropertyValue('--wander-face')),
    }))
  )
  expect(detail.map((d) => d.face)).toEqual(work.map((w) => w.face))
  for (const [i, actor] of detail.entries()) {
    expect(Math.abs(actor.ratio - work[i]!.ratio)).toBeLessThan(0.02)
  }
  const worker = actors.nth(1)
  // Hovering a worker pauses the walk, and the click left the pointer over the dialog.
  await page.mouse.move(0, 0)
  const seek = (progress: number) =>
    worker.evaluate((el, phase) => {
      const walker = el.closest('.scene-walker')!
      for (const animation of walker.getAnimations({ subtree: true })) {
        const timing = animation.effect!.getComputedTiming()
        animation.currentTime = timing.delay + Number(timing.duration) * (1 + phase)
      }
      return walker.getBoundingClientRect().left
    }, progress)
  const start = await seek(0)
  const walking = await seek(0.18)
  const direction = detail[1]!.face
  if (direction < 0) expect(walking).toBeLessThan(start)
  else expect(walking).toBeGreaterThan(start)
  await expect(worker).toHaveAttribute('data-clip', /^walk/)
  expect(Math.abs((await seek(0.45)) - start)).toBeGreaterThan(Math.abs(walking - start))
  await expect(worker).toHaveAttribute('data-clip', 'workSitDrinking')
  const pet = page.locator('.room-image-frame canvas[data-pet="dog"]')
  await expect(pet).toBeVisible()
  expect((await pet.evaluate((el) => el.clientHeight)) / detail[1]!.height).toBeCloseTo(0.65, 1)
  for (const [i, actor] of detail.entries()) {
    expect(actor.height / detail[1]!.height).toBeCloseTo(work[i]!.height / work[1]!.height, 1)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(() =>
      actors.evaluateAll(
        (nodes) =>
          nodes.length === 3 &&
          nodes.every((el) => {
            const frame = el.closest('.room-image-frame')!.getBoundingClientRect()
            const slot = el.closest('.dweller-sprite-slot')!
            const figure = slot.querySelector('.scene-dweller')!.getBoundingClientRect()
            const badge = slot.querySelector('.dweller-name-badge')!.getBoundingClientRect()
            return (
              badge.top >= frame.top &&
              badge.bottom <= figure.top + 1 &&
              figure.left >= frame.left &&
              figure.right <= frame.right
            )
          })
      )
    )
    .toBe(true)
})

test('the vault grid suspends behind room details and resumes on close', async ({ page }) => {
  // Exercise portrait alignment even after the last resident gained an animated rig.
  let blocked = false
  await page.route('**/race-supermutant.webp*', (route) => {
    // Allow Vite's asset module, then fail the bitmap fetch or legacy image load.
    if (!['fetch', 'image'].includes(route.request().resourceType())) return route.continue()
    blocked = true
    return route.abort()
  })
  await openVault(page)
  const resident = page.locator('[data-dweller-id="d1"]')
  await page
    .locator('.room-content')
    .filter({ hasText: 'Diner' })
    .first()
    .click({ position: { x: 10, y: 10 } })
  await expect(resident).toHaveCSS('animation-play-state', 'paused')
  await expect(page.locator('.room-image-frame canvas[data-body]').first()).toBeVisible()
  const portrait = page.locator('.room-image-frame .scene-dweller-portrait').last()
  await expect.poll(() => blocked).toBe(true)
  await expect(portrait).toBeVisible()
  const bootGap = await portrait.evaluate((image) => {
    const box = image.getBoundingClientRect()
    const floor = image.closest('.dweller-sprites-overlay')!.getBoundingClientRect().bottom
    // The stock female thumbnail has 17 transparent rows below the boots.
    return floor - (box.bottom - (box.height * 17) / 300)
  })
  expect(Math.abs(bootGap)).toBeLessThan(3)
  await page.keyboard.press('Escape')
  await expect(resident).not.toHaveCSS('animation-play-state', 'paused')
})

test('active incident details fit without widening a narrow vault', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await openVault(page, [raid, { ...raid, id: 'second', room_id: 'medbay1' }])
  const alert = page.locator('.incident-alert')
  await expect(alert).toContainText('2 ACTIVE')
  const layout = await alert.evaluate((button) => {
    const box = button.getBoundingClientRect()
    return {
      fits: box.left >= 0 && box.right <= innerWidth,
      visible: [...button.children].every((child) => {
        const rect = child.getBoundingClientRect()
        return (
          rect.left >= box.left &&
          rect.right <= box.right &&
          rect.top >= box.top &&
          rect.bottom <= box.bottom
        )
      }),
    }
  })
  expect(layout).toEqual({ fits: true, visible: true })

  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  for (const width of [320, 390, 640]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(nav.getByRole('button', { name: /User menu for/ })).toBeInViewport({ ratio: 1 })
    await expect(nav.getByRole('group', { name: 'Vault currency' })).toBeInViewport({ ratio: 1 })
    await expect(nav.getByRole('group', { name: 'Vault population' })).toBeInViewport({ ratio: 1 })
  }
})
