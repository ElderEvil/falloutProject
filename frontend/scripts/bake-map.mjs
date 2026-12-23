// Bakes a world into the two flat layers of the 2D map: ground.webp, and places.webp with buildings on the
// same ground. Start the editor first (pnpm run editor), then: node scripts/bake-map.mjs <out dir> [world.json]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const [, , out, world] = process.argv
if (!out) throw Error('Usage: node scripts/bake-map.mjs <out dir> [world.json]')
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 300, height: 300 } })
page.setDefaultTimeout(90_000)
page.on('pageerror', (error) => console.error(error.message))
if (world)
  await page.addInitScript(
    (text) => sessionStorage.setItem('atlas-editor', text),
    readFileSync(world, 'utf8')
  )
await page.goto('http://127.0.0.1:5187/bake.html')
await page.waitForFunction(() => window.bakeLayer)
mkdirSync(out, { recursive: true })
for (const layer of ['ground', 'places']) {
  const image = await page.evaluate((name) => window.bakeLayer(name), layer)
  writeFileSync(`${out}/${layer}.webp`, Buffer.from(image.split(',')[1], 'base64'))
}
process.exit(0)
