// Measures the 3D scene in whichever webview opens it and leaves the result in the page title.
const world = new URLSearchParams(location.search).get('world')
if (world && !sessionStorage.getItem('atlas-editor')) {
  sessionStorage.setItem('atlas-editor', await (await fetch(world)).text())
  location.reload()
  await new Promise(() => {})
}
const { TerrainScene } = await import('@/modules/map/dev/TerrainScene')
const { sampleDataset } = await import('@/modules/map/dev/sampleDataset')
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
const round = (value: number) => Math.round(value * 10) / 10

const started = performance.now()
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const scene = new TerrainScene(document.getElementById('bench')!, sampleDataset) as any
scene.updateReveal({ knownPlaces: [], revealedRoads: [], clearAll: true })
const build = performance.now() - started
const gl: WebGL2RenderingContext = scene.renderer.getContext()
const pixel = new Uint8Array(4)
const settle = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
await frame()
settle()
const firstFrame = performance.now() - started

async function measure(place: () => void) {
  place()
  for (let i = 0; i < 20; i++) await frame()
  const gaps: number[] = []
  let last = await frame()
  const end = last + 5000
  while (last < end) {
    const { camera, controls } = scene
    camera.position
      .sub(controls.target)
      .applyAxisAngle({ x: 0, y: 1, z: 0 }, 0.01)
      .add(controls.target)
    const now = await frame()
    gaps.push(now - last)
    last = now
  }
  gaps.sort((a, b) => a - b)
  // Cost of one frame without waiting for the screen; reading a pixel forces the GPU to finish.
  const from = performance.now()
  for (let i = 0; i < 20; i++) {
    scene.renderer.render(scene.scene, scene.camera)
    settle()
  }
  const { calls, triangles } = scene.renderer.info.render
  return {
    fps: round((1000 * gaps.length) / gaps.reduce((sum, gap) => sum + gap, 0)),
    slowFrame: round(gaps[Math.floor(gaps.length * 0.95)]),
    frameCost: round((performance.now() - from) / 20),
    calls,
    triangles,
  }
}
const overview = await measure(() => scene.resetView())
const close = await measure(() => scene.focusOn(sampleDataset.size / 2, sampleDataset.size / 2, 20))
const info = gl.getExtension('WEBGL_debug_renderer_info')
document.title = `RESULT ${JSON.stringify({
  gpu: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
  canvas: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
  build: round(build),
  firstFrame: round(firstFrame),
  overview,
  close,
})}`
