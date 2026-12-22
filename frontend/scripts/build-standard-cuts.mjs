// Run from frontend. Align the existing Rigby hair attachments to the two adult portrait templates.
import { chromium } from '@playwright/test'
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'

const rig = 'packages/rigby2d/assets/rigby/'
const root = '../backend/app/static/'
const base = root + 'dweller_images/variants/adult/'
const parts = JSON.parse(readFileSync(rig + 'characters.json')).options['raider-hair.webp']
const image = (path) => 'data:image/webp;base64,' + readFileSync(path).toString('base64')
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  for (const file of readdirSync(base).filter((name) => name.endsWith('_HairBrown.webp'))) {
    const female = file.includes('_Female_')
    const styles = await page.evaluate(
      async ({ source, atlas, parts, female }) => {
        const body = new Image(),
          hair = new Image()
        body.src = source
        hair.src = atlas
        await Promise.all([body.decode(), hair.decode()])
        const canvas = document.createElement('canvas')
        canvas.width = 300
        canvas.height = 600
        const ctx = canvas.getContext('2d')
        ctx.drawImage(body, 0, 0)
        const skin = ctx.getImageData(151, 143, 1, 1).data
        const output = {}
        for (const style of ['mohawk', 'spikes', 'flat', ...(female ? [] : ['bearded'])]) {
          ctx.clearRect(0, 0, 300, 600)
          // Replace the old hair silhouette, retaining the original face, ear and neck.
          ctx.fillStyle = 'rgb(' + skin.slice(0, 3).join(',') + ')'
          ctx.strokeStyle = '#20140d'
          ctx.lineWidth = 4
          const scalp = new Path2D(
            female
              ? 'M110 166 C81 136 99 75 154 75 Q210 71 216 131 L198 151Z'
              : 'M90 158 C64 110 97 65 146 65 Q197 64 203 107 L190 144Z'
          )
          ctx.fill(scalp)
          ctx.stroke(scalp)
          ctx.save()
          ctx.clip(
            new Path2D(
              female
                ? 'M0 200 H102 L108 158 Q113 141 134 161 L144 122 L176 118 L195 96 Q217 107 217 129 L300 141 V600 H0Z'
                : 'M0 138 H84 L100 137 L108 138 L114 130 L120 94 H193 L200 104 L210 104 H300 V600 H0Z'
            )
          )
          ctx.drawImage(body, 0, 0)
          ctx.restore()
          function layer(id, x, y, w, h) {
            ctx.save()
            ctx.translate(x + w, y)
            ctx.scale(-1, 1)
            ctx.drawImage(hair, ...parts[id], 0, 0, w, h)
            ctx.restore()
          }
          const id = style === 'bearded' ? 'mohawk' : style
          const frames = female
            ? { mohawk: [63, 14, 185, 185], spikes: [34, 4, 223, 216], flat: [48, 13, 211, 198] }
            : { mohawk: [47, 35, 194, 161], spikes: [54, 6, 155, 184], flat: [46, 21, 187, 175] }
          layer(id, ...frames[id])
          if (style === 'bearded') layer('beard', 49, 25, 183, 175)
          const thumb = document.createElement('canvas')
          thumb.width = 150
          thumb.height = 300
          thumb.getContext('2d').drawImage(canvas, 0, 0, 150, 300)
          output[style] = [canvas, thumb].map((c) => c.toDataURL('image/webp', 0.97))
        }
        return output
      },
      {
        source: image(base + file),
        atlas: image(rig + 'raider-hair.webp'),
        parts: parts[female ? 'female' : 'male'],
        female,
      }
    )
    for (const [style, urls] of Object.entries(styles)) {
      urls.forEach((url, i) => {
        const dir = root + (i ? 'dweller_thumbnails' : 'dweller_images') + '/variants/cuts/'
        mkdirSync(dir, { recursive: true })
        writeFileSync(
          dir + file.replace('HairBrown', 'Cut' + style[0].toUpperCase() + style.slice(1)),
          Buffer.from(url.split(',')[1], 'base64')
        )
      })
    }
  }
} finally {
  await browser.close()
}
