// Run with node scripts/build-barbershop-dyes.mjs after changing portraits.
// Bake the same palette into both static portrait sizes and a small lazy Rigby2D
// hair atlas. No game runtime pixel reads or per-dweller texture uploads.
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const rig = 'packages/rigby2d/assets/rigby'
const root = '../backend/app/static'
const legends = root + '/legendary_dweller_images'
const { characters, options } = JSON.parse(readFileSync(rig + '/characters.json'))
const image = (path) =>
  'data:image/' + path.split('.').at(-1) + ';base64,' + readFileSync(path).toString('base64')
const save = (path, url) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.from(url.split(',')[1], 'base64'))
}
// Maximum portrait hairline depth (% of height), red channel ceiling and
// reference luminance. Omit helmets, accessories and unsupported styles.
const profiles = {
  Amata: [34, 90, 40],
  Betty: [30, 113, 57],
  Bittercup: [32, 165, 92],
  Butch: [22, 98, 49],
  Chet: [22, 145, 67],
  Cooper_Howard: [23, 100, 42],
  Desdemona: [32, 163, 79],
  Hank: [23, 177, 90],
  Harkness: [21, 140, 62],
  James: [20, 115, 50],
  Lucy_MacLean: [30, 115, 47],
  Madison_Li: [31, 80, 30],
  Maximus: [21, 62, 24],
  Moira_Brown: [34, 170, 94],
  Moldaver: [34, 68, 24],
  Norm: [21, 100, 37],
  Paladin: [21, 75, 30],
  Piper: [30, 112, 64],
  Scribe_Valdez: [32, 114, 45],
}
const tints = JSON.parse(readFileSync(legends + '/tints.json'))
const palettes = {
  ...Object.fromEntries(Object.entries(tints).map(([name, rgb]) => [name, Array(4).fill(rgb)])),
  violet: [
    [68, 7, 105],
    [174, 9, 104],
    [113, 14, 149],
    [195, 14, 92],
  ],
  aurora: [
    [8, 54, 104],
    [0, 113, 140],
    [5, 140, 126],
    [11, 154, 97],
  ],
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const names = Object.keys(profiles)
  const sheets = { faces: image(rig + '/faces.webp'), styles: image(rig + '/hair-styles.webp') }
  const records = {}
  const rows = []
  for (const file of readdirSync(root + '/dweller_images/variants/adult').filter((f) =>
    f.endsWith('HairBlonde.webp')
  )) {
    const base = root + '/dweller_images/variants/adult/' + file
    rows.push({ base, source: image(base), contrast: image(base.replace('Blonde', 'Black')) })
  }
  let nextCell = 0
  function reserve([, , width, height]) {
    const i = nextCell++
    return [(i % 8) * 144, Math.floor(i / 8) * 136, width, height]
  }
  for (const name of names) {
    const key = name === 'Butch' ? 'butch-modular' : name.toLowerCase().replaceAll('_', '-')
    const parts = options['faces.webp'][key + '-faces']
    const part = characters[key].helmet ? parts.original : parts.none
    const stem = 'FOS_Dw_' + name
    const rect = reserve(part)
    const bare = characters[key].helmet ? reserve(parts.none) : undefined
    records[stem] = { key, sex: characters[key].sex, rect, bare }
    rows.push({
      name,
      source: image(legends + '/' + stem + '.png'),
      profile: profiles[name],
      layers: bare
        ? [
            [part, rect],
            [parts.none, bare],
          ]
        : [[part, rect]],
    })
  }
  // Gray hair layers for styles no named portrait wears. They have no portrait of their own.
  for (const sex of ['male', 'female'])
    for (const [style, part] of Object.entries(options['hair-styles.webp']['hair-style-' + sex])) {
      const key = 'hair-style-' + sex + '-' + style
      const rect = reserve(part)
      records[key] = { key, sex, rect }
      rows.push({ name: key, sheet: 'styles', layers: [[part, rect]] })
    }
  for (const [dye, palette] of Object.entries(palettes)) {
    const tint = Object.hasOwn(tints, dye)
    const maskOnly = dye === Object.keys(tints)[0]
    const inputs = tint ? rows.filter((row) => row.layers) : rows
    const result = await page.evaluate(
      async ({ rows, sheets, palette, tint, maskOnly, nextCell }) => {
        function surface(w, h) {
          const canvas = document.createElement('canvas')
          canvas.width = w
          canvas.height = h
          return canvas.getContext('2d')
        }
        async function load(url) {
          const img = new Image()
          img.src = url
          await img.decode()
          return img
        }
        function render(img, rect) {
          const [x, y, w, h] = rect ?? [0, 0, img.width, img.height]
          const ctx = surface(w, h)
          ctx.drawImage(img, -x, -y)
          return ctx
        }
        const encode = (ctx) => ctx.canvas.toDataURL('image/webp', 0.97)
        const art = { faces: await load(sheets.faces), styles: await load(sheets.styles) }
        const atlas = surface(8 * 144, Math.ceil(nextCell / 8) * 136)
        const portraits = []
        for (const row of rows) {
          const { profile, name } = row
          const [depth, ceiling, reference] = profile ?? [34, 255, 200]
          const original =
            !row.source || (tint && !maskOnly) ? null : render(await load(row.source))
          const mask =
            row.contrast &&
            render(await load(row.contrast)).getImageData(
              0,
              0,
              original.canvas.width,
              original.canvas.height
            ).data
          function paint(ctx, overlay) {
            const { width: w, height: h } = ctx.canvas
            const pixels = ctx.getImageData(0, 0, w, h),
              data = pixels.data
            const selected = []
            let min = h,
              max = 0
            for (let y = 0; y < (overlay ? h : (h * depth) / 100); y++)
              for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4
                const r = data[i],
                  g = data[i + 1],
                  b = data[i + 2]
                if (!data[i + 3] || r < 14) continue
                // For standard portraits the difference between two presets isolates
                // the hair without touching skin, brows or the yellow uniform.
                if (mask) {
                  if (r - mask[i] < 46 || g - mask[i + 1] < 38 || g - b < 23) continue
                } else {
                  if (!overlay && (r > ceiling || b > r + 12 || g > r + 9)) continue
                  // Protect the mouth and collars below the fringe.
                  if (overlay && name === 'Paladin' && y > h * 0.61 && x < w * 0.68) continue
                  if (!overlay) {
                    // Exclude shoulder seams and collars even on light tints.
                    if (maskOnly) {
                      if (name === 'Bittercup' && y > h * 0.295) continue
                      if (name === 'Desdemona' && y > h * 0.314) continue
                      if (name === 'Moira_Brown' && y > h * 0.32) continue
                      if (
                        name === 'Moldaver' &&
                        (y > h * 0.303 || (x > w * 0.46 && x < w * 0.77 && y > h * 0.26))
                      )
                        continue
                      if (data[i + 3] < 200) continue
                      if (
                        name === 'Piper' &&
                        (y < h * 0.11 ||
                          y > h * 0.29 ||
                          (x >= w * 0.46 && x < w * 0.75 && y >= h * 0.15))
                      )
                        continue
                    }
                    const edge = maskOnly && name === 'Bittercup' ? 0.68 : 0.758
                    if (y > h * 0.195 && x > w * 0.5 && x < w * edge) continue
                    if (y > h * 0.255 && name === 'Desdemona' && x > w * 0.36 && x < w * 0.85)
                      continue
                    if (y > h * 0.255 && name === 'Moira_Brown' && x > w * 0.36) continue
                    if (y > h * 0.249 && name === 'Scribe_Valdez' && x < w * 0.69) continue
                  }
                  if (name === 'Piper' && (g - b < 4 || r - g < 6)) continue
                }
                min = Math.min(min, y)
                max = Math.max(max, y)
                selected.push(i)
              }
            if (!selected.length) throw Error('Empty hair mask: ' + (name ?? row.base))
            // Preserve the original portrait. One luminance mask serves every natural color.
            const shades = !overlay && maskOnly ? ctx.createImageData(w, h) : null
            const lightAt = (i) => (data[i] + 2 * data[i + 1] + data[i + 2]) / 4
            // Style layers differ in brightness; their own fill colour, not the ink, is neutral.
            const fill = selected
              .map(lightAt)
              .filter((light) => light > 60)
              .sort((a, b) => a - b)
            const neutral = row.sheet ? fill[fill.length >> 1] : reference
            for (const i of selected) {
              const u = ((i / 4) % w) / w,
                v = (Math.floor(i / 4 / w) - min) / (max - min || 1)
              const t = Math.max(0, Math.min(2.999, 3 * v + 0.34 * Math.sin(8 * u + 2 * v)))
              const a = Math.floor(t),
                f = t - a
              const value =
                Math.min(1.32, lightAt(i) / neutral) ** 0.78 * (1 + 0.12 * Math.cos(23 * u + 3 * v))
              if (shades) {
                shades.data.fill(Math.max(1, Math.round(value * 160)), i, i + 3)
                shades.data[i + 3] = 255
                continue
              }
              for (let c = 0; c < 3; c++)
                data[i + c] = value * (palette[a][c] * (1 - f) + palette[a + 1][c] * f)
            }
            ctx.putImageData(shades ?? pixels, 0, 0)
          }
          if (original) paint(original, false)
          if (row.layers) {
            for (const [part, rect] of row.layers) {
              const layer = render(art[row.sheet ?? 'faces'], part)
              paint(layer, true)
              atlas.drawImage(layer.canvas, rect[0], rect[1])
            }
            if (!original) portraits.push([])
            else if (maskOnly) portraits.push([original.canvas.toDataURL()])
            else if (!tint) portraits.push([encode(original)])
          } else {
            const thumb = surface(original.canvas.width / 2, original.canvas.height / 2)
            thumb.drawImage(original.canvas, 0, 0, thumb.canvas.width, thumb.canvas.height)
            portraits.push([encode(original), encode(thumb)])
          }
        }
        return { portraits, atlas: encode(atlas) }
      },
      { rows: inputs, sheets, palette, tint, maskOnly, nextCell }
    )
    for (const [i, { base, name }] of inputs.entries()) {
      if (tint && !maskOnly) break
      const [full, thumb] = result.portraits[i]
      if (!full) continue
      if (maskOnly) save(legends + '/masks/FOS_Dw_' + name + '.png', full)
      else if (name) save(legends + '/' + dye + '/FOS_Dw_' + name + '.webp', full)
      else {
        const file = base.replace('Blonde', dye[0].toUpperCase() + dye.slice(1))
        save(file, full)
        save(file.replace('dweller_images', 'dweller_thumbnails'), thumb)
      }
    }
    save(rig + '/' + dye + '.webp', result.atlas)
  }
  writeFileSync(rig + '/dyes.json', JSON.stringify(records, null, 2) + '\n')
} finally {
  await browser.close()
}
