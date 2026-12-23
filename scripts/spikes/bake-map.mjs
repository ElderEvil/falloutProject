import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const [, , root, out, draft] = process.argv
const { chromium } = createRequire(root + '/package.json')('@playwright/test')
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const p = await b.newPage({ viewport: { width: 400, height: 300 }, reducedMotion: 'reduce' })
p.on('pageerror', (e) => console.log('pageerror', e.message))
if (draft) await p.addInitScript((w) => sessionStorage.setItem('atlas-editor', w), readFileSync(draft, 'utf8'))
await p.goto('http://127.0.0.1:5187'); await p.locator('canvas').waitFor({ timeout: 60000 })
const urls = await p.evaluate(() => { const n = performance.getEntriesByType('resource').map((r) => r.name); return ['TerrainScene.ts', '/three.js'].map((k) => n.find((u) => u.includes(k))) })
console.log(urls)
await p.evaluate(async ([sceneUrl, threeUrl]) => {
  const { TerrainScene } = await import(sceneUrl); const { sampleDataset } = await import(sceneUrl.replace('TerrainScene.ts', 'sampleDataset.ts'))
  window.T = await import(threeUrl); window.requestAnimationFrame = () => 0
  document.body.innerHTML = '<div id="t" style="width:400px;height:300px"></div>'
  const s = (window.s = new TerrainScene(document.getElementById('t'), sampleDataset)); window.size = sampleDataset.size
  s.updateReveal({ knownPlaces: [], revealedRoads: [], clearAll: true }); s.setLayerVisibility('fog', false); s.setLayerVisibility('regions', false)
}, urls)
await p.waitForTimeout(3000)
const variants = { flat: { lean: 0, nature: false }, lean: { lean: 0.75, nature: false }, nature: { lean: 0.75, nature: true } }
for (const [name, v] of Object.entries(variants)) {
  const t = Date.now()
  const url = await p.evaluate(({ lean, nature }) => {
    const { s, T, size } = window, PX = 4096
    s.updateDetailVisibility()
    const wild = ['tree','bush','rock','deadTree','cypress','reeds','lilies','charredPine','snowPine','sunkenHouse','shipwreck','mesaPillar','glassShard','grainSilo']
    const meshes = new Set(s.detailSpecs.map((d) => d.mesh))
    for (const c of s.detailGroup.children) if (!meshes.has(c)) c.visible = !nature
    for (const d of s.detailSpecs) {
      d.mesh.visible = !nature || wild.includes(d.kind)
      const a = d.mesh.instanceMatrix.array
      for (let i = 0; i < d.mesh.count; i++) for (const c of [0, 4, 8]) a[i * 16 + c + 2] -= lean * a[i * 16 + c + 1]
      d.mesh.instanceMatrix.needsUpdate = true; d.mesh.frustumCulled = false
    }
    s.scene.fog = null; s.renderer.toneMappingExposure = 1.45
    const h = size / 2, cam = new T.OrthographicCamera(-h, h, h, -h, 1, 400)
    cam.position.set(0, 200, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix()
    s.renderer.setPixelRatio(1); s.renderer.setSize(PX, PX, false); s.renderer.shadowMap.needsUpdate = true
    s.renderer.render(s.scene, cam)
    return s.renderer.domElement.toDataURL('image/webp', 0.86)
  }, v)
  const buf = Buffer.from(url.split(',')[1], 'base64'); writeFileSync(`${out}-${name}.webp`, buf); console.log(name, (buf.length / 1e6).toFixed(2), 'MB', Date.now() - t, 'ms')
}
process.exit(0)
