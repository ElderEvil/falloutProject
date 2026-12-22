// Run with Vite serving the frontend. Render the same idle pose and hair as the live vault.
import { chromium } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

const browser = await chromium.launch({ channel: 'chromium' })
try {
  const page = await browser.newPage()
  page.on('pageerror', console.error)
  await page.goto(process.argv[2] ?? 'http://localhost:5173')
  const portraits = await page.evaluate(async () => {
    const { animateVaultActor } = await import('/src/modules/dwellers/models/vaultRenderer.ts')
    const { ASSEMBLED } = await import('/packages/rigby2d/src/rigbyStudy.ts')
    const { hairChoices } = await import('/packages/rigby2d/src/hair.ts')
    const { default: supported } = await import('/packages/rigby2d/assets/rigby/dyes.json?import')
    const canvas = document.createElement('canvas')
    const portrait = document.createElement('canvas')
    portrait.width = 160
    portrait.height = 320
    const ctx = portrait.getContext('2d')
    const result = {}
    for (const [file, { key }] of Object.entries(supported)) {
      const { name, sex } = ASSEMBLED.characters[key]
      for (const cut of Object.keys(hairChoices(sex))) {
        if (cut === 'none') continue
        const url = '/static/legendary_dweller_images/' + cut + '/' + file + '.webp'
        await new Promise((resolve, reject) => {
          const stop = animateVaultActor(
            canvas,
            name,
            () => ({ clip: 'idle', speed: 0 }),
            (visible) => {
              stop()
              if (!visible) return reject(Error(url))
              ctx.clearRect(0, 0, portrait.width, portrait.height)
              ctx.drawImage(canvas, -80, 0)
              result[url] = portrait.toDataURL('image/webp', 0.97)
              resolve()
            },
            undefined,
            url,
            true
          )
          if (!stop) reject(Error(name))
        })
      }
    }
    return result
  })
  for (const [url, data] of Object.entries(portraits)) {
    const path = '../backend/app' + url
    mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
    writeFileSync(path, Buffer.from(data.split(',')[1], 'base64'))
  }
} finally {
  await browser.close()
}
