import { test, expect } from '@playwright/test'

test('room preview dweller feet align with the floor inside the room frame', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/room-preview.html')
  const lift = await page.locator('.dweller-sprites-overlay').evaluate((overlay) => {
    const frame = overlay.closest('.room-image-frame')!
    const overlayBounds = overlay.getBoundingClientRect()
    const frameBounds = frame.getBoundingClientRect()
    return (frameBounds.bottom - overlayBounds.bottom) / frameBounds.height
  })
  expect(lift).toBeCloseTo(0.0725, 3)
})

test('room preview portraits keep their aspect ratio and size over the room background', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/room-preview.html?portrait=1')
  const portrait = page.locator('.scene-dweller-portrait').first()
  await expect(portrait).toBeVisible()
  await expect(portrait).toHaveCSS('object-fit', 'contain')
  await expect(portrait).toHaveCSS('object-position', '50% 100%')
  await expect
    .poll(() => portrait.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)
  const slot = portrait.locator('..')
  await expect(slot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(slot).toHaveCSS('border-top-width', '0px')
  const proportions = await portrait.evaluate((image: HTMLImageElement) => {
    const bounds = image.getBoundingClientRect()
    const slotBounds = image.closest('button')!.getBoundingClientRect()
    return {
      source: image.naturalWidth / image.naturalHeight,
      rendered: bounds.width / bounds.height,
      slot: slotBounds.width / slotBounds.height,
      centered: Math.abs(bounds.x + bounds.width / 2 - slotBounds.x - slotBounds.width / 2),
      slotScale: slotBounds.height / 64,
      renderedHeight: bounds.height,
    }
  })
  expect(proportions.source).toBeLessThan(1)
  expect(proportions.rendered).toBeCloseTo(proportions.source, 2)
  expect(proportions.slot).toBeCloseTo(proportions.source, 2)
  expect(proportions.centered).toBeLessThan(1)
  expect(proportions.slotScale).toBeGreaterThan(1)
  const containment = await page.evaluate(() => {
    const overlay = document.querySelector('.dweller-sprites-overlay')!
    const frame = overlay.closest('.room-image-frame')!
    const overlayBounds = overlay.getBoundingClientRect()
    const frameBounds = frame.getBoundingClientRect()
    return {
      left: overlayBounds.left - frameBounds.left,
      right: frameBounds.right - overlayBounds.right,
      top: overlayBounds.top - frameBounds.top,
      bottom: frameBounds.bottom - overlayBounds.bottom,
    }
  })
  expect(containment.left).toBeGreaterThanOrEqual(0)
  expect(containment.right).toBeGreaterThanOrEqual(0)
  expect(containment.top).toBeGreaterThanOrEqual(0)
  expect(containment.bottom).toBeGreaterThanOrEqual(0)
  const portraitHeight = proportions.renderedHeight
  const emptySlot = page.locator('.scene-empty-worker').first()
  const emptySlotBounds = await emptySlot.evaluate((slot) => {
    const bounds = slot.getBoundingClientRect()
    return { width: bounds.width, height: bounds.height }
  })
  expect(emptySlotBounds.width / emptySlotBounds.height).toBeCloseTo(proportions.source, 2)
  expect(emptySlotBounds.height).toBeCloseTo(portraitHeight, 0)
  const emptyIcon = emptySlot.locator('.empty-dweller-silhouette')
  await expect(emptyIcon).toBeVisible()
  await expect(emptyIcon).toHaveAttribute('aria-hidden', 'true')
  const emptyIconBounds = await emptyIcon.evaluate((icon) => {
    const bounds = icon.getBoundingClientRect()
    return { ratio: bounds.width / bounds.height, height: bounds.height }
  })
  expect(emptyIconBounds.ratio).toBeLessThan(1)
  expect(emptyIconBounds.height).toBeLessThan(emptySlotBounds.height)
  const fallback = page.locator('.scene-dweller .scene-dweller-icon').first()
  await expect(fallback).toBeVisible()
  const fallbackBounds = await fallback.evaluate((icon) => {
    const bounds = icon.getBoundingClientRect()
    const slot = icon.closest('button')!.getBoundingClientRect()
    return {
      height: bounds.height,
      ratio: bounds.width / bounds.height,
      slotRatio: slot.width / slot.height,
    }
  })
  expect(fallbackBounds.height).toBeLessThanOrEqual(portraitHeight)
  expect(fallbackBounds.ratio).toBeCloseTo(proportions.source, 2)
  expect(fallbackBounds.slotRatio).toBeCloseTo(proportions.source, 2)
})

test('room preview renders the equipped pet beside its dweller', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/room-preview.html?pet=1')
  const pet = page.locator('.combat-pet').first()
  await expect(pet).toBeVisible()
  await expect(pet.locator('img')).toHaveAttribute('alt', /Dogmeat/)

  const petBounds = await pet.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return {
      width: bounds.width,
      height: bounds.height,
      bottom: bounds.bottom,
      right: bounds.right,
      left: bounds.left,
    }
  })
  const worker = page.getByRole('button', { name: 'Open Ada Worker', exact: true })
  const workerBounds = await worker.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return { height: bounds.height, bottom: bounds.bottom, left: bounds.left, right: bounds.right }
  })
  expect(petBounds.left).toBeGreaterThanOrEqual(workerBounds.left - 0.1)
  expect(petBounds.right).toBeLessThanOrEqual(workerBounds.right + 0.1)
  expect(petBounds.height).toBeLessThan(workerBounds.height)
  expect(petBounds.width / petBounds.height).toBeCloseTo(1.5, 1)
  expect(Math.abs(petBounds.bottom - workerBounds.bottom)).toBeLessThanOrEqual(2)
  await worker.hover()
  await page.getByRole('button', { name: 'Unassign Ada Worker', exact: true }).click()
  await expect(worker).toHaveCount(0)
})

test('room preview shows a silhouette when a thumbnail fails to load', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/room-preview.html?broken=1')
  const worker = page.getByRole('button', { name: 'Open Ada Worker', exact: true })
  await expect(worker.locator('img')).toHaveCount(0)
  const fallback = worker.locator('.scene-dweller-icon')
  await expect(fallback).toBeVisible()
  const fallbackRatio = await fallback.evaluate((icon) => {
    const bounds = icon.getBoundingClientRect()
    return bounds.width / bounds.height
  })
  expect(fallbackRatio).toBeCloseTo(2 / 3, 2)
})

test('touch users see unassign controls for workers and apprentices', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  const page = await context.newPage()
  try {
    await page.goto('/tests/e2e/fixtures/room-preview.html')
    const worker = page.getByRole('button', { name: 'Unassign Ada Worker', exact: true })
    const apprentice = page.getByRole('button', { name: 'Unassign Ash Apprentice', exact: true })
    await expect(worker).toHaveCSS('opacity', '1')
    await expect(apprentice).toHaveCSS('opacity', '1')
    const buttonSizes: Array<{ width: number; height: number }> = []
    for (const name of ['Open Ada Worker', 'Open Ash Apprentice']) {
      const portrait = page.getByRole('button', { name, exact: true })
      buttonSizes.push(
        await portrait.evaluate((element) => {
          const bounds = element.getBoundingClientRect()
          return { width: bounds.width, height: bounds.height }
        })
      )
    }
    expect(buttonSizes[0]!.width / buttonSizes[0]!.height).toBeCloseTo(2 / 3, 2)
    expect(buttonSizes[0]!.height).toBeGreaterThan(100)
    // Firefox reports slightly different fractional bounds at different x positions.
    expect(buttonSizes[1]!.width).toBeCloseTo(buttonSizes[0]!.width, 3)
    expect(buttonSizes[1]!.height).toBeCloseTo(buttonSizes[0]!.height, 3)
    await worker.tap()
    await expect(page.getByRole('button', { name: 'Assign worker', exact: true })).toHaveCount(2)
    await apprentice.tap()
    await expect(
      page.getByRole('button', { name: 'Assign child or teen apprentice to this slot' })
    ).toBeVisible()
  } finally {
    await context.close()
  }
})

test('desktop unassign controls appear on hover and keyboard focus', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/room-preview.html')
  const worker = page.getByRole('button', { name: 'Unassign Ada Worker', exact: true })
  await expect(worker).toHaveCSS('opacity', '0')
  const portrait = page.getByRole('button', { name: 'Open Ada Worker', exact: true })
  await portrait.hover()
  await expect(page.getByRole('tooltip')).toContainText('Ada Worker')
  expect(
    await portrait.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)
  ).toContain('radial-gradient')
  await expect(worker).toHaveCSS('opacity', '1')
  await page.mouse.move(0, 0)
  await expect(worker).toHaveCSS('opacity', '0')
  await worker.focus()
  await expect(worker).toHaveCSS('opacity', '1')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Open Ada Worker', exact: true })).toHaveCount(0)
})

test('small room avatars keep the pet, apprentice badge and level readable', async ({ page }) => {
  // The 28px square avatar is the reduced-motion layout.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/room-preview.html?pet=1&grid=1')
  const avatar = page.getByRole('group', {
    name: 'Ada Worker (Lv50), apprentice in Strength, pet Dogmeat',
    exact: true,
  })
  const geometry = await avatar.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    const pet = element.querySelector('.dweller-pet')!.getBoundingClientRect()
    const level = element.querySelector('.dweller-level')!.getBoundingClientRect()
    const apprentice = element.querySelector('.apprentice-badge')!.getBoundingClientRect()
    return {
      width: bounds.width,
      petBottom: pet.bottom,
      levelTop: level.top,
      petRight: pet.right,
      apprenticeLeft: apprentice.left,
    }
  })
  expect(geometry.width).toBe(28)
  expect(geometry.petBottom).toBeLessThanOrEqual(geometry.levelTop)
  expect(geometry.petRight).toBeLessThanOrEqual(geometry.apprenticeLeft)
})

for (const width of [390, 1280]) {
  test(`pets stay inside full room previews at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/tests/e2e/fixtures/room-preview.html?pet=1&full=1')
    const layout = await page.locator('.dweller-sprites-overlay').evaluate((overlay) => {
      const frame = overlay.parentElement!.getBoundingClientRect()
      const portraits = [...overlay.querySelectorAll('.scene-dweller')].map((el) =>
        el.getBoundingClientRect()
      )
      const pets = [...overlay.querySelectorAll('.combat-pet')].map((el) =>
        el.getBoundingClientRect()
      )
      return pets.map((pet, i) => ({
        left: pet.left,
        right: pet.right,
        frameRight: frame.right,
        frameLeft: frame.left,
        previousRight: i ? portraits[i - 1]!.right : frame.left,
      }))
    })
    expect(layout).toHaveLength(6)
    for (const pet of layout) {
      expect(pet.right).toBeLessThanOrEqual(pet.frameRight + 0.1)
      expect(pet.left).toBeGreaterThanOrEqual(pet.frameLeft - 0.1)
      expect(pet.left).toBeGreaterThanOrEqual(pet.previousRight - 0.1)
    }
  })
}

for (const occupancy of ['', '&full=1&onepet=1', '&full=1']) {
  test(`equipping pets preserves dweller slot geometry ${occupancy || 'small room'}`, async ({
    page,
  }) => {
    const measure = () =>
      page.locator('.dweller-sprite-slot').evaluateAll((slots) =>
        slots.map((slot) => {
          const bounds = slot.getBoundingClientRect()
          return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
        })
      )
    await page.goto(`/tests/e2e/fixtures/room-preview.html?portrait=1${occupancy}`)
    await expect(page.locator('.dweller-sprite-slot').first()).toBeVisible()
    const before = await measure()
    await page.goto(`/tests/e2e/fixtures/room-preview.html?portrait=1&pet=1${occupancy}`)
    await expect(page.locator('.combat-pet').first()).toBeVisible()
    const after = await measure()
    expect(after).toHaveLength(before.length)
    after.forEach((slot, i) => {
      for (const key of ['x', 'y', 'width', 'height'] as const)
        expect(slot[key]).toBeCloseTo(before[i]![key], 1)
    })
    for (const pet of await page.locator('.combat-pet').all()) {
      const geometry = await pet.evaluate((el) => {
        const p = el.getBoundingClientRect()
        const owner = el.closest('.dweller-sprite-slot')!.getBoundingClientRect()
        return { left: p.left, right: p.right, ownerLeft: owner.left, ownerRight: owner.right }
      })
      expect(geometry.left).toBeGreaterThanOrEqual(geometry.ownerLeft - 0.1)
      expect(geometry.right).toBeLessThanOrEqual(geometry.ownerRight + 0.1)
    }
  })
}

test('flying pets hover beside the owner instead of standing on the floor', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tests/e2e/fixtures/room-preview.html?pet=1&flying=1')
  const pet = page.locator('.combat-pet')
  await expect(pet.getByRole('img', { name: /Polly/ })).toBeVisible()
  const geometry = await pet.evaluate((el) => {
    const p = el.getBoundingClientRect()
    const owner = el.closest('.scene-occupant')!.getBoundingClientRect()
    return { bottom: p.bottom, ownerBottom: owner.bottom, ownerHeight: owner.height }
  })
  expect(geometry.ownerBottom - geometry.bottom).toBeGreaterThan(geometry.ownerHeight * 0.3)
  await expect(pet.locator('.actor-ground-shadow')).toHaveCount(0)
  await pet.locator('img').evaluate((img) => {
    ;(img as HTMLImageElement).src = 'data:image/png;base64,not-an-image'
  })
  await expect(pet.locator('svg[role="img"]')).toHaveAttribute('aria-label', /Polly/)
  const fallbackBottom = await pet.evaluate((el) => el.getBoundingClientRect().bottom)
  expect(fallbackBottom).toBeCloseTo(geometry.bottom, 1)
})

test('missing room art leaves names and workers unobstructed', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/tests/e2e/fixtures/room-preview.html?full=1')
  const notice = page.getByText('No Image Available', { exact: true })
  await expect(notice).toBeVisible()
  const bottom = await notice.evaluate((el) => el.getBoundingClientRect().bottom)
  const badges = page.locator('.dweller-name-badge')
  await expect(badges).toHaveCount(6)
  const top = await badges.evaluateAll((names) =>
    Math.min(...names.map((name) => name.getBoundingClientRect().top))
  )
  expect(bottom).toBeLessThanOrEqual(top)
})

test('six mutants fit on both sides of the compact room breakpoint', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('visual-effects:living-vault-choice', 'true'))
  await page.goto('/tests/e2e/fixtures/room-preview.html?grid&crowded')
  const row = page.locator('.room-dwellers--living')
  await expect(row.locator('.dweller-avatar')).toHaveCount(6)
  for (const width of [200, 191, 190]) {
    const slack = await row.evaluate((el, roomWidth) => {
      el.parentElement!.style.width = roomWidth + 'px'
      const avatars = [...el.querySelectorAll('.dweller-avatar')]
      const occupied = avatars.reduce((sum, a) => sum + a.getBoundingClientRect().width, 0)
      return (
        el.clientWidth -
        8 -
        occupied -
        (avatars.length - 1) * parseFloat(getComputedStyle(el).columnGap)
      )
    }, width)
    expect(Math.abs(slack)).toBeLessThan(1)
  }
})
