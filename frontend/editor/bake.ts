import { TerrainScene } from '@/modules/map/dev/TerrainScene'
import { sampleDataset } from '@/modules/map/dev/sampleDataset'

const PIXELS = 4096
window.requestAnimationFrame = () => 0
Object.assign(window, {
  async bakeLayer(name: 'ground' | 'places') {
    const scene = new TerrainScene(document.getElementById('bake')!, sampleDataset)
    await scene.landmarksReady
    const image = scene.bakeMap(PIXELS, name === 'places')
    scene.dispose()
    return image
  },
})
