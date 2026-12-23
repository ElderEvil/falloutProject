import races from '../../packages/rigby2d/assets/rigby/races.json' with { type: 'json' }
import catalog from '../../packages/rigby2d/assets/rigby/characters.json' with { type: 'json' }
import { hairDyes } from '../../packages/rigby2d/src/hair'
import { test, expect, type Page } from '@playwright/test'

const roster = [
  ...Object.keys(races).map((id) => id.replaceAll('-', ' ')),
  ...Object.values(catalog.characters).map(({ name }) => name),
  'Snip Snip',
].sort((a, b) => a.localeCompare(b))

async function chooseMotion(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test('equipment and exported rigs remain playable', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/dev')
  const link = page.getByRole('link', { name: 'Dweller motion lab', exact: true })
  await expect(link).toBeVisible()
  await link.click()
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await page.getByRole('button', { name: 'Pause animation' }).click()
  await expect(page.getByRole('combobox', { name: 'Expression' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Character' }).click()
  await page.getByRole('option', { name: 'James', exact: true }).click()
  const phase = await stage.getAttribute('data-phase')
  const art = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const before = await art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  await page.getByRole('combobox', { name: 'Outfit', exact: true }).click()
  await page.getByRole('option', { name: 'Raider' }).click()
  await expect(stage).toHaveAttribute('data-phase', phase!)
  expect(await art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).not.toBe(before)
  for (const [label, choice] of [
    ['Weapon', 'Hunting rifle'],
    ['Headwear', 'Military cap'],
    ['Character', 'Betty'],
  ]) {
    await page.getByRole('combobox', { name: label, exact: true }).click()
    await page.getByRole('option', { name: choice, exact: true }).click()
  }
  await page.getByRole('button', { name: 'Joints', exact: true }).click()
  await page.getByRole('button', { name: 'Mirror', exact: true }).click()
  await page.getByRole('button', { name: 'Reload exported rig' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Rig serialized and reloaded' })
  ).toBeVisible()
  await expect(stage).toHaveAttribute('data-phase', phase!)
  await page.getByRole('button', { name: 'Walk', exact: true }).click()
  await page.getByRole('button', { name: 'Play animation' }).click()
  await expect.poll(() => stage.getAttribute('data-phase')).not.toBe('0.000')
  await page.getByRole('button', { name: 'Crowd ×36', exact: true }).click()
  await expect(stage).toHaveAttribute('data-mode', 'crowd')
  await expect(page.getByText(/36 actors ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Pause animation' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Rig JSON', exact: true }).click()
  expect((await download).suggestedFilename()).toContain('dweller-quarter-betty.json')
  expect(errors).toEqual([])
})

test('the study fits a narrow screen and respects reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  await expect(page.getByRole('button', { name: 'Play animation' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  )
})

test('keeps motion controls and long state names inside a narrow stage', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=piper&clip=workWeaponMachinery02')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true', {
    timeout: 15000,
  })
  const panel = page.getByRole('region', { name: 'Animation stage' })
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.getByRole('combobox', { name: 'Work motion' }).click()
    await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'Challenge', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Challenge motion' })).toBeVisible()
})

test('Butch can switch between travel and a centered walk while paused', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=butch')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  const stage = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const frame = () => stage.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const start = await frame()
  const travel = page.getByRole('button', { name: 'Travel' })
  await travel.click()
  expect(await frame()).not.toBe(start)
  await travel.click()
  expect(await frame()).toBe(start)
})

test('Amata restores her original modular walk after a wardrobe change', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=amata')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  const frame = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const original = await frame()
  await page.getByRole('combobox', { name: 'Outfit', exact: true }).click()
  await page.getByRole('option', { name: 'Scientist' }).click()
  await expect.poll(frame).not.toBe(original)
  await page.getByRole('button', { name: 'Restore original look' }).click()
  await expect.poll(frame).toBe(original)
  await page.locator('[data-slot="slider"]').click()
  await expect(stage).toHaveAttribute('data-phase', '0.500')
  await page.getByRole('button', { name: 'Reset animation' }).click()
  await expect.poll(frame).toBe(original)
})

test('Amata’s rear knee has continuous suit fabric on the forward step', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=amata')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await page.locator('[data-slot="slider"]').click()
  await expect(stage).toHaveAttribute('data-phase', '0.500')
  const continuous = await page
    .getByLabel('Animated dwellers rendered by Rigby2D')
    .evaluate((canvas: HTMLCanvasElement) => {
      const ctx = document.createElement('canvas').getContext('2d')!
      // Sample the exposed rear knee just left of the overlapping front leg.
      ctx.drawImage(canvas, 608, 394, 6, 13, 0, 0, 6, 13)
      const pixels = ctx.getImageData(0, 0, 6, 13).data
      return pixels.every((value, index) => index % 4 !== 2 || value > 85)
    })
  expect(continuous).toBe(true)
})

test('Lucy shares the paused walk and idle clock with Amata', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=lucy')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  const frame = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const swap = async (name: string) => {
    await page.getByRole('combobox', { name: 'Character' }).click()
    await page.getByRole('option', { name, exact: true }).click()
    await expect(stage).toHaveAttribute('data-phase', '0.500')
  }
  for (const clip of ['Walk', 'Idle']) {
    await page.getByRole('button', { name: clip, exact: true }).click()
    await page.locator('[data-slot="slider"]').click()
    const lucy = await frame()
    await swap('Amata')
    expect(await frame()).not.toBe(lucy)
    await swap('Lucy MacLean')
    expect(await frame()).toBe(lucy)
  }
})

test('a legacy cast link opens the modular rig, keeps the selected frame and switches run timing', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=legendary&cast=lucy-maclean')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('0.7 s', { exact: true })).toBeVisible()
  await page.locator('[data-slot="slider"]').click()
  const select = page.getByRole('combobox', { name: 'Character' })
  await select.click()
  await page.getByRole('option', { name: 'Nick Valentine' }).click()
  await expect(page.getByText('0.57 s', { exact: true })).toBeVisible()
  await expect(stage).toHaveAttribute('data-phase', '0.500')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(select).toContainText('Norm')
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await page.getByRole('button', { name: 'Reload exported rig' }).click()
  await expect(stage).toHaveAttribute('data-phase', '0.500')
  await page.getByRole('button', { name: 'Crowd ×36', exact: true }).click()
  await expect(page.getByText(/36 actors ·/)).toBeVisible()
  expect(errors).toEqual([])
})

test('plays mapped work, dance, reaction and armed-run source clips', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=butch')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  const art = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const frame = () => art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  for (const [label, state] of [
    ['Dance', 'Dancing'],
    ['Sit', 'WorkingSit'],
    ['Work', 'WorkingHammering'],
    ['Hit', 'FistHit'],
    ['Talk', 'Talking'],
  ] as const) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(page.getByText(`${state} →`)).toBeVisible()
    const start = await frame()
    await page.locator('[data-slot="slider"]').click()
    expect(await frame(), label).not.toBe(start)
  }
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Running →')).toBeVisible()
  await page.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await page.getByRole('option', { name: 'Hunting rifle', exact: true }).click()
  await expect(page.getByText('FightRunningRifle →')).toBeVisible()
  await page.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await page.getByRole('option', { name: 'Baseball bat', exact: true }).click()
  await expect(page.getByText('FightBaseballRun →')).toBeVisible()
  await page.getByRole('button', { name: 'Attack', exact: true }).click()
  await expect(page.getByText('FightBaseball →')).toBeVisible()
  await chooseMotion(page, 'Attack motion', 'FightBaseball2')
  await expect(page.getByText('FightBaseball2 →')).toBeVisible()
})

test('previews representative work, challenge and state motions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=piper&clip=workWater')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  await expect(page.getByText('WorkingWater →')).toBeVisible()
  const art = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const frame = () => art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const start = await frame()
  await chooseMotion(page, 'Work motion', 'WorkingButcher')
  await expect(page.getByText('WorkingButcher →')).toBeVisible()
  await page.locator('[data-slot="slider"]').click()
  expect(await frame()).not.toBe(start)
  await page.getByRole('button', { name: 'Challenge', exact: true }).click()
  await expect(page.getByText('ChallengeIdle →')).toBeVisible()
  await chooseMotion(page, 'Challenge motion', 'ChallengeHacking')
  await expect(page.getByText('ChallengeHacking →')).toBeVisible()
  await chooseMotion(page, 'State motion', 'IncidentRun')
  await expect(page.getByText('IncidentRun →')).toBeVisible()
  await chooseMotion(page, 'State motion', 'WalkingHappy')
  await expect(page.getByText('WalkingHappy →')).toBeVisible()
  await chooseMotion(page, 'State motion', 'CombatSpecial')
  await expect(page.getByText('CombatSpecial →')).toBeVisible()
})

test('stows weapons during work and restores them after work', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=piper&clip=workDrinking')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  const frame = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const drinking = await frame()
  await chooseMotion(page, 'Weapon', 'Fat Man')
  expect((await frame()) === drinking).toBe(true)
  await page.getByRole('button', { name: 'Idle', exact: true }).click()
  const armed = await frame()
  await chooseMotion(page, 'Weapon', 'Unarmed')
  expect(await frame()).not.toBe(armed)
})

test('Snip Snip handles unsupported URL and character switch motions', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=snip-snip&clip=workDrinking')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  await chooseMotion(page, 'Character', 'Piper')
  await page.getByRole('button', { name: 'Challenge', exact: true }).click()
  await chooseMotion(page, 'Character', 'Snip Snip')
  await expect(page.getByRole('button', { name: 'Saw arm' })).toBeVisible()
  expect(errors).toEqual([])
})

test('selects animated race rigs and returns to a human with wardrobe controls', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=piper&clip=walk')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true', {
    timeout: 15000,
  })
  const art = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const frame = () => art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const outfit = page.getByRole('combobox', { name: 'Outfit', exact: true })
  for (const name of ['ghoul female sane', 'supermutant male average', 'synth gen1', 'Piper']) {
    const before = await frame()
    await chooseMotion(page, 'Character', name)
    await expect(page.getByRole('combobox', { name: 'Character' })).toHaveText(name)
    await expect(outfit).toHaveCount(name === 'Piper' ? 1 : 0)
    expect(await frame()).not.toBe(before)
  }
})

test('selects every rig from one character list', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=female')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  await expect(page.getByRole('combobox', { name: 'Mode' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Character' })).toContainText('Piper')
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Character' }).click()
  await expect(page.getByRole('option')).toHaveText(roster)
  await expect(page.getByRole('option', { name: /· card/ })).toHaveCount(0)
  await expect(page.getByText(/^(Equipment|Portraits|Male|Female|Legendary cards)$/)).toHaveCount(0)
  await page.getByRole('option', { name: 'Amata', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Character' })).toContainText('Amata')
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Attack', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Character' }).click()
  await page.getByRole('option', { name: 'Lucy MacLean', exact: true }).click()
  await page.getByRole('button', { name: 'Attack', exact: true }).click()
  await page.getByRole('combobox', { name: 'Character' }).click()
  await page.getByRole('option', { name: 'Piper', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Character' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Attack', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Dance', exact: true })).toBeVisible()
})

test('Wilzig’s old card link opens his modular outfit and wraps to the first dweller', async ({
  page,
}) => {
  await page.goto('/dev/dweller-motion-lab?dweller=card-52')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  const character = page.getByRole('combobox', { name: 'Character' })
  await expect(character).toHaveText('Wilzig')
  await expect(page.getByRole('combobox', { name: 'Outfit', exact: true })).toBeVisible()
  await chooseMotion(page, 'Character', roster.at(-1)!)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(character).toHaveText(roster[0]!)
  await page.getByRole('button', { name: 'Previous', exact: true }).click()
  await expect(character).toHaveText(roster.at(-1)!)
})

test('legendary dwellers play the full source clip set', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=legendary&cast=red')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  const art = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const frame = () => art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  for (const [label, state] of [
    ['Attack', 'FightFist'],
    ['Dance', 'Dancing'],
    ['Sit', 'WorkingSit'],
    ['Work', 'WorkingHammering'],
    ['Hit', 'FistHit'],
    ['Talk', 'Talking'],
  ] as const) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(page.getByText(`${state} →`)).toBeVisible()
    const start = await frame()
    await page.locator('[data-slot="slider"]').click()
    expect(await frame(), label).not.toBe(start)
  }
})

test('assembled characters deep-link and swap through the equipment rig', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=red')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await expect(page.getByRole('combobox', { name: 'Character' })).toContainText('Red')
  await expect(page.getByRole('combobox', { name: 'Outfit', exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Headwear', exact: true })).toBeVisible()
  const art = page.getByLabel('Animated dwellers rendered by Rigby2D')
  const frame = () => art.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const redFrame = await frame()
  await page.getByRole('button', { name: 'Walk', exact: true }).click()
  await page.locator('[data-slot="slider"]').click()
  await page.getByRole('combobox', { name: 'Character' }).click()
  await page.getByRole('option', { name: 'Piper', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Character' })).toContainText('Piper')
  await expect(stage).toHaveAttribute('data-phase', '0.500')
  expect(await frame()).not.toBe(redFrame)
  for (const [label, choice] of [
    ['Expression', 'Angry'],
    ['Outfit', 'NCR ranger'],
    ['Headwear', 'NCR ranger helmet'],
  ]) {
    const before = await frame()
    await page.getByRole('combobox', { name: label, exact: true }).click()
    await page.getByRole('option', { name: choice, exact: true }).click()
    await expect(stage).toHaveAttribute('data-phase', '0.500')
    await expect.poll(frame).not.toBe(before)
  }
  const dressed = await frame()
  await page.getByRole('button', { name: 'Reload exported rig' }).click()
  await expect.poll(frame).toBe(dressed)
  await page.getByRole('button', { name: 'Attack', exact: true }).click()
  await expect(page.getByText('FightFist →')).toBeVisible()
  await page.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await page.getByRole('option', { name: '10mm pistol', exact: true }).click()
  await expect(page.getByText('FightGun →')).toBeVisible()
  const pistol = await frame()
  await page.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await page.getByRole('option', { name: 'Alien blaster', exact: true }).click()
  await expect(page.getByText('FightInstitutePistol →')).toBeVisible()
  await expect.poll(frame).not.toBe(pistol)
  await page.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await page.getByRole('option', { name: 'Laser rifle', exact: true }).click()
  await expect(page.getByText('FightInstituteRifle →')).toBeVisible()
  const armed = await frame()
  await page.getByRole('button', { name: 'Reload exported rig' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Rig serialized and reloaded' })
  ).toBeVisible()
  await expect.poll(frame).toBe(armed)
  await page.getByRole('button', { name: 'Crowd ×36', exact: true }).click()
  await expect(stage).toHaveAttribute('data-mode', 'crowd')
  await expect(page.getByText(/36 actors ·/)).toBeVisible()
  await page.goto('/dev/dweller-motion-lab?dweller=legendary&cast=red')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await expect(page.getByRole('combobox', { name: 'Character' })).toContainText('Red')
  await expect(page.getByRole('combobox', { name: 'Expression' })).toBeVisible()
  expect(errors).toEqual([])
})

test('Snip Snip can remove each tool independently and reload the chosen setup', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=snip-snip')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  await expect(page.getByRole('combobox', { name: 'Expression' })).toHaveCount(0)
  const frame = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const both = await frame()
  await page.getByRole('button', { name: 'Saw arm' }).click()
  await expect.poll(frame).not.toBe(both)
  const left = await frame()
  await page.getByRole('button', { name: 'Left tool' }).click()
  await expect.poll(frame).not.toBe(left)
  const chassis = await frame()
  await page.getByRole('button', { name: 'Reload exported rig' }).click()
  await expect.poll(frame).toBe(chassis)
})

test('stride comparison preserves phase and keeps running boots above the floor', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=maximus')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const slider = page.locator('[data-slot="slider"]')
  const bounds = (await slider.boundingBox())!
  await slider.click({ position: { x: bounds.width * 0.8, y: bounds.height / 2 } })
  const phase = await stage.getAttribute('data-phase')
  const bottom = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => {
        const ctx = document.createElement('canvas').getContext('2d')!
        ctx.drawImage(canvas, 450, 440, 300, 100, 0, 0, 300, 100)
        const pixels = ctx.getImageData(0, 0, 300, 100).data
        for (let i = pixels.length - 1; i >= 0; i -= 4)
          if (pixels[i]! > 127) return 440 + Math.floor(i / 1200)
        throw new Error('No visible boot')
      })
  const corrected = await bottom()
  expect(corrected).toBeLessThanOrEqual(490)
  const original = page.getByRole('switch', { name: 'Original APK stride' })
  await original.click()
  await expect(original).toBeChecked()
  await expect(stage).toHaveAttribute('data-phase', phase!)
  expect(await bottom()).toBeGreaterThan(corrected)
  await original.click()
  await expect(original).not.toBeChecked()
  expect(await bottom()).toBe(corrected)
})

test('pets switch breeds, species, and motion variants without losing the dweller', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?pet=cat')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const select = async (name: string, option: string) => {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  const frame = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  await expect(page.getByText(/ANI_Cat_Stand/)).toBeVisible()
  await select('Coat', 'Maine Coon')
  await select('Animation variant', 'Idle 05')
  await expect(page.getByText(/ANI_Cat_Idle05/)).toBeVisible()
  await click('Walk')
  const start = await frame()
  await page.locator('[data-slot="slider"]').click()
  await expect.poll(frame).not.toBe(start)
  await click('Dog')
  await expect(stage).toHaveAttribute('data-phase', '0.500')
  await expect(page.getByText(/Dog_Walk ·/)).toBeVisible()
  await select('Coat', 'Australian Shepherd')
  await expect(page.getByText(/Dog_Walk_FloppyEars/)).toBeVisible()
  await click('Run')
  await expect(page.getByText(/Dog_Run_FloppyEars/)).toBeVisible()
  await select('Coat', 'Husky')
  await expect(page.getByText(/Dog_Run ·/)).toBeVisible()
  await click('Attack')
  await select('Animation variant', 'Fight Attack 03')
  await expect(page.getByText(/Dog_Fight_Attack_03/)).toBeVisible()
  const before = await frame()
  await click('Reload exported rig')
  await expect.poll(frame).toBe(before)
  const download = page.waitForEvent('download')
  await click('Rig JSON')
  expect((await download).suggestedFilename()).toBe('pet-dog.json')
  await click('Dwellers')
  await expect(page.getByRole('combobox', { name: 'Character' })).toContainText('Piper')
  await click('Work')
  await click('Pets')
  await expect(page.getByText(/Dog_Idle_05/)).toBeVisible()
  expect(errors).toEqual([])
})

test('macaw, mini deathclaw, rollerbrain, and drone render their own rigs', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?pet=macaw')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const select = async (name: string, option: string) => {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  await expect(page.getByText(/Macaw_Stand_Ground/)).toBeVisible()
  await select('Coat', 'Scarlet')
  await click('Walk')
  await expect(page.getByText(/Macaw_Walk_Ground/)).toBeVisible()
  await click('Run')
  await expect(page.getByText(/Macaw_Run_Fly/)).toBeVisible()
  await click('Mini Deathclaw')
  await expect(page.getByText(/ANI_MiniDeathclaw_Run/)).toBeVisible()
  await click('Idle')
  await expect(page.getByText(/ANI_MiniDeathclaw_Stand/)).toBeVisible()
  await click('Rollerbrain')
  await expect(page.getByText(/ANI_Rollerbrain_Stand/)).toBeVisible()
  await click('Alien Drone')
  await expect(page.getByText(/Drone_Stand_Ground/)).toBeVisible()
  await click('Run')
  await expect(page.getByText(/Drone_Walk_Fly/)).toBeVisible()
  expect(errors).toEqual([])
})

test('previews kick and hit reactions, holds a fallen pose and replays it', async ({ page }) => {
  await page.goto('/dev/dweller-motion-lab?dweller=piper')
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await page.getByRole('button', { name: 'Attack', exact: true }).click()
  await chooseMotion(page, 'Attack motion', 'Kick')
  await expect(page.getByText('FightNoWeapon →')).toBeVisible()
  await page.getByRole('button', { name: 'Hit', exact: true }).click()
  await chooseMotion(page, 'Reaction', 'MeleeHit')
  await expect(page.getByText('MeleeHit →')).toBeVisible()
  await chooseMotion(page, 'Reaction', 'Dead2')
  await expect(stage).toHaveAttribute('data-phase', '1.000')
  await page.getByRole('button', { name: 'Play animation' }).click()
  await expect(stage).not.toHaveAttribute('data-phase', '1.000')
  await expect(stage).toHaveAttribute('data-phase', '1.000')
})

test('specialist motion persists across actions and resets on changing equipment', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-motion-lab?dweller=piper')
  await expect(page.getByTestId('rigby-stage')).toHaveAttribute('data-ready', 'true')
  const family = page.getByRole('combobox', { name: 'Specialist motion' })
  await chooseMotion(page, 'Specialist motion', 'PlasmaThrower')
  for (const [action, suffix] of [
    ['Idle', 'Idle'],
    ['Walk', 'Walk'],
    ['Run', 'Run'],
    ['Attack', ''],
  ]) {
    await page.getByRole('button', { name: action, exact: true }).click()
    await expect(page.getByText(`FightPlasmaThrower${suffix} →`)).toBeVisible()
  }
  await page.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await page.getByRole('option', { name: 'Laser pistol', exact: true }).click()
  await expect(family).toHaveText('Match equipment')
  await expect(page.getByText('FightInstitutePistol →')).toBeVisible()
})

test('legendary body art follows the paused pose, outfit coverage and reset', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(
    '/dev/dweller-motion-lab?dweller=bittercup&view=close&tattoo=rose&earrings=drop&lip=cuff&septum=ring'
  )
  const stage = page.getByTestId('rigby-stage')
  await expect(stage).toHaveAttribute('data-ready', 'true')
  await expect(page.getByRole('button', { name: 'Close-up' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const frame = () =>
    page
      .getByLabel('Animated dwellers rendered by Rigby2D')
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const original = await frame()
  await chooseMotion(page, 'Hair', 'Raider mohawk')
  const crest = await frame()
  expect(crest).not.toBe(original)
  await chooseMotion(page, 'Hair', 'Spiked ponytail')
  expect(await frame()).not.toBe(crest)
  await chooseMotion(page, 'Headwear', 'Military cap')
  await expect(page.getByRole('combobox', { name: 'Hair', exact: true })).toHaveText(
    'Original hair'
  )
  await chooseMotion(page, 'Headwear', 'No headwear')
  expect(await frame()).toBe(original)
  await chooseMotion(page, 'Septum', 'None')
  expect(await frame()).not.toBe(original)
  await chooseMotion(page, 'Septum', 'Steel ring')
  expect(await frame()).toBe(original)
  await chooseMotion(page, 'Outfit', 'Lab coat')
  await expect(page.getByText(/Ink covered/)).toBeVisible()
  await chooseMotion(page, 'Outfit', 'Raider')
  await expect(page.getByText(/Ink covered/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Restore original look' }).click()
  for (const name of ['Earrings', 'Septum', 'Lip piercing', 'Body tattoos']) {
    await expect(page.getByRole('combobox', { name, exact: true })).toHaveText('None')
  }
})

test('every dye preserves the helmet mask on Piper’s hair', async ({ page }) => {
  await page.goto('/dev')
  const mismatches = await page.evaluate(
    async (colors) => {
      const root = '/packages/rigby2d/assets/rigby/'
      const manifest = await (await fetch(root + 'characters.json')).json()
      const dyes = await (await fetch(root + 'dyes.json')).json()
      async function alpha(name: string, [x, y, w, h]: number[]) {
        const image = new Image()
        image.src = root + name + '.webp'
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, -x, -y)
        return ctx.getImageData(0, 0, w, h).data.filter((_, i) => i % 4 === 3)
      }
      const original = await alpha('faces', manifest.options['faces.webp']['piper-faces'].original)
      const stale = []
      for (const color of colors) {
        const dyed = await alpha(color, dyes.FOS_Dw_Piper.rect)
        if (dyed.length !== original.length || dyed.some((a, i) => a !== original[i]))
          stale.push(color)
      }
      return stale
    },
    [...hairDyes]
  )
  expect(mismatches).toEqual([])
})
