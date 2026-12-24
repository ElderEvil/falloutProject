import { Pose, type Attachment } from '@fallout/rigby2d'
import { ATLAS_IMAGES, REGIONS, createStudySkeleton } from '@fallout/rigby2d/dwellers'
import * as T from 'three'

export interface ArmorControls {
  clip: string
  x: number
  y: number
  color: number
  roughness: number
  metal: number
  power: number
}

// Blur the silhouette at two scales to round the plates, then add the
// painted panel details. The blue channel masks metal away from the ink.
function makeMaps(paint: HTMLCanvasElement) {
  const ctx = paint.getContext('2d')!
  const size = paint.width
  const original = ctx.getImageData(0, 0, size, size)
  const surface = document.createElement('canvas')
  surface.width = surface.height = size
  const work = surface.getContext('2d')!
  const heights = new Float32Array(size * size)
  for (const radius of [8, 1.5]) {
    work.clearRect(0, 0, size, size)
    work.filter = 'blur(' + radius + 'px)'
    work.drawImage(paint, 0, 0)
    const blurred = work.getImageData(0, 0, size, size).data
    for (let i = 0; i < heights.length; i++) {
      const j = 4 * i
      heights[i] +=
        radius === 8 ? (20 * blurred[j + 3]) / 255 : (3 * blurred[j + 1] + 2 * blurred[j + 3]) / 255
    }
  }
  const normal = ctx.createImageData(size, size)
  const mask = ctx.createImageData(size, size)
  for (let i = size; i < heights.length - size; i++) {
    const j = i * 4
    const x = (heights[i - 1] - heights[i + 1]) * 0.5
    const y = (heights[i + size] - heights[i - size]) * 0.5
    const scale = 127 / Math.hypot(x, y, 1)
    normal.data.set([128 + x * scale, 128 + y * scale, 128 + scale, 255], j)
    const pigment = original.data[j + 1]
    mask.data.set([0, 255, pigment * 1.7, 255], j)
  }
  function texture(pixels: ImageData) {
    const tex = new T.DataTexture(pixels.data, size, size)
    tex.magFilter = tex.minFilter = T.LinearFilter
    tex.needsUpdate = true
    return tex
  }
  const map = texture(original)
  map.colorSpace = T.SRGBColorSpace
  return { map, normalMap: texture(normal), metalnessMap: texture(mask) }
}

async function armorMaps() {
  const pages = await Promise.all(
    [ATLAS_IMAGES['outfits.webp'], ATLAS_IMAGES['faces.webp']].map(async (url) => {
      const image = new Image()
      image.src = url
      await image.decode()
      return image
    })
  )
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const ctx = canvas.getContext('2d')!
  const regions = new Map<string, number[]>()
  for (const [name, { rect, page }] of Object.entries(REGIONS)) {
    if (
      !name.startsWith('paladin-PowerArmor_51-') &&
      !['paladin-faces-normal', 'paladin-faces-PowerArmor_51'].includes(name)
    )
      continue
    const [sx, sy, w, h] = rect
    const x = (regions.size % 5) * 200 + 24,
      y = Math.floor(regions.size / 5) * 200 + 24
    regions.set(name, [x, y, w, h])
    ctx.drawImage(pages[page === 'faces.webp' ? 1 : 0], sx, sy, w, h, x, y, w, h)
  }
  return { regions, maps: makeMaps(canvas) }
}

type Plate = Attachment & { uvs: number[]; triangles: number[] }
export async function armorStage(canvas: HTMLCanvasElement) {
  const rig = createStudySkeleton('paladin', false, {
    outfit: 'PowerArmor_51',
    headwear: 'PowerArmor_51',
    expression: 'normal',
  })
  const pose = new Pose(rig)
  const { regions, maps } = await armorMaps()
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  })
  const camera = new T.OrthographicCamera(0, 400, 440, 0, 0.1, 20)
  camera.position.z = 10
  const scene = new T.Scene()
  const lamp = new T.PointLight()
  const rim = new T.DirectionalLight(0x84caff, 3)
  rim.position.set(-1, 1, 0.15)
  scene.add(lamp, rim, new T.HemisphereLight(0xfff4df, 0x85aecc, 1.6))
  const common = {
    map: maps.map,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
  }
  const original = new T.MeshBasicMaterial(common)
  const metal = new T.MeshStandardMaterial({
    ...common,
    ...maps,
    emissiveMap: maps.map,
    emissive: 0xffffff,
    emissiveIntensity: 0.34,
  })
  const geometry = new T.BufferGeometry()
  const positions = new T.Float32BufferAttribute(new Float32Array(512 * 3), 3)
  const uv = new T.Float32BufferAttribute(new Float32Array(512 * 2), 2)
  geometry.setAttribute('position', positions)
  geometry.setAttribute(
    'normal',
    new T.Float32BufferAttribute(Array.from({ length: 512 }, () => [0, 0, 1]).flat(), 3)
  )
  geometry.setAttribute('uv', uv)
  const suit = new T.Mesh<T.BufferGeometry, T.Material>(geometry, original)
  suit.frustumCulled = false
  scene.add(suit)
  renderer.setClearColor(0, 0)
  renderer.autoClear = false
  return {
    draw(time: number, options: ArmorControls) {
      const clip = rig.animations.find((a) => a.name === options.clip)!
      pose.reset(rig)
      pose.apply(rig, clip, time % clip.duration, 1)
      pose.local[0].x = 192
      pose.local[0].y = 28
      pose.updateWorld(rig)
      let count = 0
      for (const slot of (pose as Pose & { drawOrder: number[] }).drawOrder) {
        const part = pose.slotAttachment(rig, slot) as Plate | null
        if (!part) continue
        const region = regions.get(part.image)
        if (!region) continue
        const [x, y, w, h] = region
        const xy = pose.worldVertices(rig, slot, part)
        for (const index of part.triangles) {
          const i = index * 2
          positions.setXYZ(count, xy[i], xy[i + 1], 0)
          uv.setXY(count++, (x + w * part.uvs[i]) / 1024, (y + h * part.uvs[i + 1]) / 1024)
        }
      }
      geometry.setDrawRange(0, count)
      positions.needsUpdate = uv.needsUpdate = true
      lamp.position.set(options.x, options.y, 230)
      lamp.color.set(options.color)
      lamp.intensity = options.power * 180000
      metal.metalness = options.metal
      metal.roughness = options.roughness
      renderer.clear()
      for (const side of [0, 1]) {
        suit.material = side ? metal : original
        renderer.setViewport((side * canvas.width) / 2, 0, canvas.width / 2, canvas.height)
        renderer.render(scene, camera)
      }
    },
    dispose() {
      Object.values(maps).forEach((t) => t.dispose())
      geometry.dispose()
      metal.dispose()
      original.dispose()
      renderer.dispose()
    },
  }
}
