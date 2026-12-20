import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import palette from '../../src/modules/dwellers/dev/assets/palette.json' with { type: 'json' }

/** The frame scrubber is the shared Slider (a thumb, not an input): step to a frame by keyboard. */
async function scrub(page: Page, frame: string | number) {
  const thumb = page.getByRole('slider', { name: 'Frame' })
  await thumb.focus()
  await thumb.press('Home')
  for (let step = 0; step < Number(frame); step++) await thumb.press('ArrowRight')
  await expect(thumb).toHaveAttribute('aria-valuenow', String(frame))
}

test('compares existing and generated poses without a session or automatic motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  const studio = page.getByRole('region', { name: 'Dweller studio' })
  const button = (name: string) => studio.getByRole('button', { name, exact: true })
  const pixels = () =>
    studio.locator('canvas').evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL())
  await expect(button('Play')).toBeEnabled()
  await expect(button('Smile')).toBeDisabled()
  await expect(button('Existing')).toHaveAttribute('aria-pressed', 'true')
  const initial = await pixels()
  await button('Next frame').click()
  expect(await pixels()).not.toBe(initial)
  await button('Previous frame').click()
  expect(await pixels()).toBe(initial)
  await button('Next frame').click()
  await button('Compare source portrait').click()
  expect(await pixels()).not.toBe(initial)
  await button('Show animated pose').click()
  expect(await pixels()).toBe(initial)
  await button('Existing heads').click()
  await expect(button('Mechanic')).toBeEnabled()
  const mixed = await pixels()
  expect(mixed).not.toBe(initial)
  await button('Generated').click()
  await expect(button('Talking')).toBeEnabled()
  expect(await pixels()).not.toBe(mixed)
  await button('Talking').click()
  await expect(page).toHaveURL(/expression=talk/)
  await button('Close-up').click()
  await expect(page).toHaveURL(/camera=face/)
  await page.reload()
  await expect(button('Talking')).toHaveAttribute('aria-pressed', 'true')
  await expect(button('Close-up')).toHaveAttribute('aria-pressed', 'true')
  await button('Play').click()
  await expect(studio.getByRole('slider')).not.toHaveAttribute('aria-valuenow', '5')
})

test('matches each source portrait at mid-step, including the lifted rear boot', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  const sources = ['butch', 'amata'].map(
    (name) =>
      'data:image/png;base64,' +
      readFileSync(`src/modules/dwellers/dev/assets/${name}.png`, 'base64')
  )
  const matches = await page
    .locator('canvas[aria-label="Male and female dwellers"]')
    .evaluate(async (stage, portraits) => {
      return Promise.all(
        ['Butch', 'Amata'].map(async (sex, index) => {
          const portrait = new Image()
          portrait.src = portraits[index]!
          await portrait.decode()
          const canvas = document.createElement('canvas')
          canvas.width = 300
          canvas.height = 600
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(portrait, 0, 0, 300, 600)
          const reference = ctx.getImageData(0, 0, 300, 600).data
          ctx.clearRect(0, 0, 300, 600)
          ctx.drawImage(stage as HTMLCanvasElement, index * 450, 0, 450, 900, 0, 0, 300, 600)
          const actual = ctx.getImageData(0, 0, 300, 600).data
          function overlap(left: number, top: number, right: number, bottom: number) {
            let intersection = 0
            let union = 0
            for (let y = top; y < bottom; y++) {
              for (let x = left; x < right; x++) {
                const alpha = (y * 300 + x) * 4 + 3
                const a = reference[alpha]! > 127
                const b = actual[alpha]! > 127
                if (a && b) intersection++
                if (a || b) union++
              }
            }
            return intersection / union
          }
          return {
            sex,
            body: overlap(0, 0, 300, 600),
            rear: overlap(0, 460, 140, 590),
            front: overlap(145, 490, 300, 590),
          }
        })
      )
    }, sources)
  for (const match of matches) {
    expect(match.body, JSON.stringify(matches)).toBeGreaterThan(0.96)
    expect(match.rear).toBeGreaterThan(0.9)
    expect(match.front).toBeGreaterThan(0.9)
  }
})

test('the trousers hide the far hand on the opposite stride', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await scrub(page, '21')
  const colors = await page
    .locator('canvas[aria-label="Male and female dwellers"]')
    .evaluate((stage) => {
      const ctx = (stage as HTMLCanvasElement).getContext('2d')!
      // Sample the visible thigh just beyond the near fingertips on each body.
      return [
        [186, 390],
        [494, 384],
      ].map(([x, y]) => Array.from(ctx.getImageData(x! * 1.5, y! * 1.5, 1, 1).data))
    })
  for (const color of colors) {
    expect(color[3]).toBe(255)
    expect(color[2]).toBeGreaterThan(color[0]!)
  }
})

test('the raised thigh keeps a smooth contour through the passing pose', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await scrub(page, '26')
  const inset = await page
    .locator('canvas[aria-label="Male and female dwellers"]')
    .evaluate((stage) => {
      const ctx = (stage as HTMLCanvasElement).getContext('2d')!
      const edge = (y: number) =>
        ctx.getImageData(0, y, 450, 1).data.findIndex((v, i) => i % 4 === 3 && v > 127) >> 2
      // At the back of the bent knee, limit the notch to half the thigh radius.
      return edge(592) - edge(555)
    })
  expect(inset).toBeLessThan(26)
})

test('the exposed waist has no sleeve remnant and the leading boot has a sole', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  const alpha = (left: number, top: number) =>
    page
      .locator('canvas[aria-label="Male and female dwellers"]')
      .evaluate(
        (stage, [x, y]) =>
          (stage as HTMLCanvasElement).getContext('2d')!.getImageData(x!, y!, 1, 1).data[3],
        [left, top]
      )
  expect.soft(await alpha(285, 874)).toBeGreaterThan(127)
  await scrub(page, '21')
  expect(await alpha(619, 435)).toBeLessThan(128)
})

test('far hands reach forward and the exposed hip meets the jacket', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  const canvas = page.locator('canvas[aria-label="Male and female dwellers"]')
  await scrub(page, '1')
  const reach = await canvas.evaluate((stage) => {
    const ctx = (stage as HTMLCanvasElement).getContext('2d')!
    return [0, 450].map((left) => {
      const pixels = ctx.getImageData(left, 450, 450, 180).data
      let right = 0
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i]! > 127) right = Math.max(right, Math.floor(i / 4) % 450)
      return right
    })
  })
  expect.soft(reach[0]).toBeGreaterThan(433)
  expect.soft(reach[1]).toBeGreaterThan(412)
  await scrub(page, '21')
  const seam = await canvas.evaluate((stage) => {
    const ctx = (stage as HTMLCanvasElement).getContext('2d')!
    return Array.from(ctx.getImageData(309, 490, 1, 20).data).filter((_, i) => i % 4 === 3)
  })
  expect(Math.min(...seam)).toBeGreaterThan(127)
})

test('both heads shift with the upper body during the walk', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  async function headCenters(frame: string) {
    await scrub(page, frame)
    return page.locator('canvas[aria-label="Male and female dwellers"]').evaluate((stage) => {
      const ctx = (stage as HTMLCanvasElement).getContext('2d')!
      return [0, 450].map((left) => {
        const pixels = ctx.getImageData(left, 0, 450, 255).data
        let sum = 0,
          count = 0
        for (let i = 3; i < pixels.length; i += 4)
          if (pixels[i]! > 127) {
            sum += Math.floor(i / 4) % 450
            count++
          }
        return sum / count
      })
    })
  }
  const forward = await headCenters('13')
  const back = await headCenters('29')
  forward.forEach((x, i) => expect(x - back[i]!).toBeGreaterThan(10))
})

test('scrubs work actions on both rigs with planted boots and mirrored targets', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?action=sequence')
  const studio = page.getByRole('region', { name: 'Dweller studio' })
  const button = (name: string) => studio.getByRole('button', { name, exact: true })
  await expect(button('Play')).toBeEnabled()
  const figures = () =>
    studio.locator('canvas').evaluate(
      (stage, target) => {
        const ctx = (stage as HTMLCanvasElement).getContext('2d')!
        return [0, 450].map((x) => {
          const pixels = ctx.getImageData(x, 0, 450, 900).data
          // Ignore antialiasing inside the silhouette. Track the soles in the bottom strip.
          const boots = { left: 450, right: 0, floor: 0 }
          let left = 450,
            right = 0,
            top = 900,
            bottom = 0
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i]! < 128) continue
            const col = Math.floor(i / 4) % 450
            const row = Math.floor(i / (450 * 4))
            const color = (pixels[i - 3]! << 16) | (pixels[i - 2]! << 8) | pixels[i - 1]!
            if (color === target) {
              left = Math.min(left, col)
              right = Math.max(right, col)
              top = Math.min(top, row)
              bottom = Math.max(bottom, row)
            }
            if (row >= 846) {
              boots.left = Math.min(boots.left, col)
              boots.right = Math.max(boots.right, col)
              boots.floor = row
            }
          }
          // The crosshair has a transparent center. Only the hand or tool can fill it.
          const cx = Math.round((left + right) / 2)
          const cy = Math.round((top + bottom) / 2)
          const contact = pixels[4 * (450 * cy + cx) + 3]
          return { boots, left, right, cy, contact }
        })
      },
      parseInt(palette.target.slice(1), 16)
    )
  await scrub(page, 0)
  const rest = await figures()
  await scrub(page, 16)
  const working = await figures()
  await button('Left').click()
  await expect(button('Left')).toHaveAttribute('aria-pressed', 'true')
  const mirrored = await figures()
  for (const [i, figure] of working.entries()) {
    expect(figure.boots.floor).toBeGreaterThan(846)
    // The rear heel lifts. The toe box can flex by one rig unit over its planted sole.
    expect(figure.boots.left).toBeGreaterThan(rest[i]!.boots.left + 4)
    expect(Math.abs(figure.boots.right - rest[i]!.boots.right)).toBeLessThanOrEqual(3)
    expect(figure.boots.floor).toBe(rest[i]!.boots.floor)
    expect(figure.left).toBeLessThan(figure.right)
    expect(figure.cy).toBeGreaterThan(figure.boots.floor - 135)
    expect(figure.cy).toBe(rest[i]!.cy)
    expect(rest[i]!.contact).toBe(0)
    expect(figure.contact).toBe(255)
    expect(mirrored[i]!.contact).toBe(255)
    expect(Math.abs(figure.right + mirrored[i]!.left - 449)).toBeLessThan(3)
  }
  await button('Right').click()
  await button('Reach').click()
  for (const height of ['High', 'Waist', 'Low']) {
    await button(height).click()
    await expect(button(height)).toHaveAttribute('aria-pressed', 'true')
    for (const figure of await figures()) expect(figure.contact).toBe(255)
  }
})

test('the case grip uses each dweller’s skin or the mechanic gloves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?action=hold&outfit=blue')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await scrub(page, 16)
  const grips = () =>
    page.locator('canvas').evaluate((stage) => {
      const ctx = (stage as HTMLCanvasElement).getContext('2d')!
      // Sample the knuckles above the case handle on both rigs.
      return [
        [257, 586],
        [721, 557],
      ].map(([x, y]) =>
        Array.from(ctx.getImageData(x!, y!, 1, 1).data.slice(0, 3), (n) =>
          n.toString(16).padStart(2, '0')
        ).join('')
      )
    })
  expect(await grips()).toEqual([palette.skin.male.slice(1), palette.skin.female.slice(1)])
  await page.getByRole('button', { name: 'Mechanic', exact: true }).click()
  const glove = palette.outfits.teal.gloves.slice(1)
  expect(await grips()).toEqual([glove, glove])
})

test('the low tool pose has a continuous contour from belt to thigh', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?action=sequence&outfit=teal')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await scrub(page, 16)
  const ledges = await page.locator('canvas').evaluate((stage) => {
    const ctx = (stage as HTMLCanvasElement).getContext('2d')!
    // Follow the back of the pelvis just below the tilted belt, at 3x studio scale.
    return [0, 450].map((left, i) => {
      const { data } = ctx.getImageData(left, i ? 680 : 689, 180, 10)
      const edge = Array.from({ length: 10 }, (_, y) => {
        let x = 0
        while (x < 180 && data[(y * 180 + x) * 4 + 3]! < 128) x++
        return x
      })
      return Math.max(...edge.slice(1).map((x, y) => edge[y]! - x))
    })
  })
  for (const jump of ledges) expect(jump).toBeLessThan(5)
})

test('kneeling grounds one knee between the rear toe and the forward boot', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?action=kneel')
  await expect(page.getByRole('button', { name: 'Kneel', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await scrub(page, 16)
  const contacts = await page.locator('canvas').evaluate((stage) => {
    const ctx = (stage as HTMLCanvasElement).getContext('2d')!
    return [0, 450].map((left, i) => {
      const floor = i ? 861 : 873
      // Sample just above the floor and below the expected antialiasing fringe.
      return [floor - 5, floor + 5].map((y) =>
        [105, 240, 340].map((x) => ctx.getImageData(left + x, y, 1, 1).data[3]! > 127)
      )
    })
  })
  for (const [grounded, below] of contacts) {
    expect(grounded).toEqual([true, true, true])
    expect(below).toEqual([false, false, false])
  }
})

test('running swings the near fist from behind the hip to beyond the chest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?motion=run&outfit=teal')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  for (const frame of [0, 16]) {
    await scrub(page, frame)
    const hands = await page.locator('canvas').evaluate(
      (stage, glove) => {
        const ctx = (stage as HTMLCanvasElement).getContext('2d')!
        return [0, 450].map((left) => {
          const data = ctx.getImageData(left, 0, 450, 900).data
          let sumX = 0
          let count = 0
          let bottom = 0
          for (let i = 0; i < data.length; i += 4) {
            if (((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!) !== glove) continue
            count++
            sumX += (i / 4) % 450
            bottom = Math.floor(i / 1800)
          }
          return { count, bottom, x: sumX / count }
        })
      },
      parseInt(palette.outfits.teal.gloves.slice(1), 16)
    )
    for (const [index, hand] of hands.entries()) {
      const center = (index ? 78 : 71) * 3
      if (frame === 0) expect(hand.x).toBeLessThan(center - 90)
      else expect(hand.x).toBeGreaterThan(center + 100)
      expect(hand.count).toBeGreaterThan(50)
      expect(hand.bottom).toBeLessThan(540)
    }
  }
})

test('review aids, one dweller and keyboard stepping stay in the link and change the stage', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/dev/dweller-studio?art=original')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  const studio = page.getByRole('region', { name: 'Dweller studio' })
  const button = (name: string) => studio.getByRole('button', { name, exact: true })
  const canvas = studio.locator('canvas[aria-label="Male and female dwellers"]')
  const pixels = () => canvas.evaluate((stage) => (stage as HTMLCanvasElement).toDataURL())

  const plain = await pixels()
  await button('Guides').click()
  await expect(button('Guides')).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/guides=on/)
  expect(await pixels()).not.toBe(plain)

  await button('Guides').click()
  await button('Female').click()
  await expect(page).toHaveURL(/dwellers=female/)
  const alone = await pixels()
  expect(alone).not.toBe(plain)

  // Keyboard stepping once the stage, not a control, has the pointer: one frame forward, then back.
  const frame = studio.getByRole('slider', { name: 'Frame' })
  const start = Number(await frame.getAttribute('aria-valuenow'))
  await canvas.click()
  await page.keyboard.press('ArrowRight')
  await expect(frame).toHaveAttribute('aria-valuenow', String((start + 1) % 32))
  await page.keyboard.press('ArrowLeft')
  await expect(frame).toHaveAttribute('aria-valuenow', String(start))
})
