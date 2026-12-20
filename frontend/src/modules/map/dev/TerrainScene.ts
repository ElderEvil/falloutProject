import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  biomeBytes,
  elevationBytes,
  terrainAtlas,
  waterBytes,
  type TerrainPlace,
  type TerrainRoute,
} from './terrainFixture'

const WORLD_SIZE = 100
const HALF = WORLD_SIZE / 2
const HEIGHT_SCALE = 18
const BASE_Y = -2.5

const BIOME_HEX: Record<string, number> = {
  alpine: 0xcbc4b3,
  rock: 0x71685d,
  marsh: 0x4b6345,
  shore: 0xb19c79,
  forest: 0x31492c,
  grassland: 0x6f8048,
  scrub: 0x8a7552,
  badlands: 0xa36245,
}

const COLORS = {
  snow: 0xebe8dc,
  rock: 0x756b5f,
  wetEarth: 0x74694f,
  underwater: 0x2e3c38,
  waterShallow: 0x4d8587,
  waterDeep: 0x143744,
  roadCasing: 0x443a2c,
  roadTop: 0xceb98c,
  railBed: 0x4b4238,
  railSteel: 0xb9b5a9,
  river: 0x2e6b78,
  regionLine: 0xe7d8b2,
  preview: 0xffd166,
  raid: 0xff7043,
  slab: 0x1b1e19,
  background: 0x0a1113,
  fog: 0x17262a,
  sun: 0xffe9c8,
  sky: 0xa9c8d2,
  ground: 0x241e15,
  fill: 0x8fb6c9,
}

export interface TerrainSceneCallbacks {
  onProject?: (id: string, x: number, y: number, visible: boolean) => void
  onHover?: (info: HoverInfo | null) => void
}

export interface HoverInfo {
  x: number
  y: number
  elevation: number
  water: boolean
  biome: string
  regionId: string | null
}

export interface OverlayAnchor {
  id: string
  x: number
  y: number
  lift?: number
}

export interface RevealState {
  knownPlaces: readonly TerrainPlace[]
  revealedRoads: readonly TerrainRoute[]
  clearAll?: boolean
}

export interface LayerVisibility {
  fog: boolean
  regions: boolean
  rivers: boolean
  roads: boolean
  rails: boolean
}

function mapToWorld(x: number, y: number): [number, number] {
  return [x - HALF, y - HALF]
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value))
}

function smoothstep(lo: number, hi: number, value: number): number {
  const t = clamp((value - lo) / (hi - lo), 0, 1)
  return t * t * (3 - 2 * t)
}

function colorMix(a: THREE.Color, b: THREE.Color, t: number): THREE.Color {
  return a.clone().lerp(b, clamp(t, 0, 1))
}

class TerrainScene {
  private readonly container: HTMLElement
  private readonly callbacks: TerrainSceneCallbacks
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera: THREE.PerspectiveCamera
  private readonly controls: OrbitControls
  private readonly terrainMesh: THREE.Mesh
  private readonly fogMesh: THREE.Mesh
  private readonly fogUniforms: { uReveal: { value: THREE.Texture } }
  private readonly layers = new Map<string, THREE.Object3D>()
  private readonly overlayItems = new Map<string, OverlayAnchor>()
  private readonly resizeObserver: ResizeObserver
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()
  private revealTexture: THREE.Texture | null = null
  private revealData: Uint8ClampedArray | null = null
  private revealSize = 0
  private previewMesh: THREE.Mesh | null = null
  private raidGroup: THREE.Group | null = null
  private animationFrame = 0
  private pointerInside = false
  private hoverDirty = false
  private disposed = false
  private readonly regionPolygons: TerrainAtlasRegionPolygon[]

  constructor(container: HTMLElement, callbacks: TerrainSceneCallbacks = {}) {
    this.container = container
    this.callbacks = callbacks
    this.regionPolygons = terrainAtlas.regions.map((region) => ({
      id: region.id,
      polygon: region.polygon,
    }))
    this.scene.background = new THREE.Color(COLORS.background)
    this.scene.fog = new THREE.Fog(COLORS.background, 175, 300)

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.0
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.domElement.className = 'terrain-canvas'
    container.appendChild(this.renderer.domElement)

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.2, 420)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.085
    this.controls.rotateSpeed = 0.55
    this.controls.zoomSpeed = 0.8
    this.controls.panSpeed = 0.8
    this.controls.minDistance = 32
    this.controls.maxDistance = 225
    this.controls.minPolarAngle = 0.16
    this.controls.maxPolarAngle = 1.38
    this.controls.target.set(0, 3.5, 0)
    this.resetView()

    this.setupLights()

    this.terrainMesh = this.buildTerrainMesh()
    this.scene.add(this.terrainMesh)
    this.scene.add(this.buildSkirt())
    this.scene.add(this.buildWaterMesh())

    const riverMesh = this.buildRiverMesh()
    this.layers.set('rivers', riverMesh)
    this.scene.add(riverMesh)

    const roadsGroup = this.buildRoadsGroup()
    this.layers.set('roads', roadsGroup)
    this.scene.add(roadsGroup)

    const railsGroup = this.buildRailsGroup()
    this.layers.set('rails', railsGroup)
    this.scene.add(railsGroup)

    const regionsGroup = this.buildRegionLines()
    this.layers.set('regions', regionsGroup)
    this.scene.add(regionsGroup)

    const fog = this.buildFogMesh()
    this.fogMesh = fog.mesh
    this.fogUniforms = fog.uniforms
    this.layers.set('fog', this.fogMesh)
    this.scene.add(this.fogMesh)
    this.updateReveal({ knownPlaces: [], revealedRoads: [] })

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove)
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave)
    this.controls.addEventListener('change', this.handleControlsChange)
    this.animate()
  }

  private setupLights(): void {
    const hemisphere = new THREE.HemisphereLight(COLORS.sky, COLORS.ground, 0.68)
    this.scene.add(hemisphere)
    const sun = new THREE.DirectionalLight(COLORS.sun, 3.35)
    sun.position.set(-74, 58, 48)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -76
    sun.shadow.camera.right = 76
    sun.shadow.camera.top = 76
    sun.shadow.camera.bottom = -76
    sun.shadow.camera.near = 5
    sun.shadow.camera.far = 230
    sun.shadow.bias = -0.0007
    sun.shadow.normalBias = 0.09
    this.scene.add(sun)
    const fill = new THREE.DirectionalLight(COLORS.fill, 0.26)
    fill.position.set(58, 32, -50)
    this.scene.add(fill)
  }

  private heightAtMap(x: number, y: number): number {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const fx = clamp((x / 100) * (width - 1), 0, width - 1)
    const fy = clamp((y / 100) * (height - 1), 0, height - 1)
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = Math.min(width - 1, x0 + 1)
    const y1 = Math.min(height - 1, y0 + 1)
    const tx = fx - x0
    const ty = fy - y0
    const h00 = elevationBytes[y0 * width + x0]
    const h10 = elevationBytes[y0 * width + x1]
    const h01 = elevationBytes[y1 * width + x0]
    const h11 = elevationBytes[y1 * width + x1]
    const top = h00 * (1 - tx) + h10 * tx
    const bottom = h01 * (1 - tx) + h11 * tx
    return ((top * (1 - ty) + bottom * ty) / 255) * HEIGHT_SCALE
  }

  private waterAtMap(x: number, y: number): number {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
    const level = waterBytes[iy * width + ix]
    return level <= 0 ? 0 : (level / 255) * HEIGHT_SCALE
  }

  private surfaceAtMap(x: number, y: number): number {
    return Math.max(this.heightAtMap(x, y), this.waterAtMap(x, y))
  }

  private biomeAtMap(x: number, y: number): string {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
    return terrainAtlas.biomes[biomeBytes[iy * width + ix]] ?? 'wasteland'
  }

  private regionAtMap(x: number, y: number): string | null {
    for (const region of this.regionPolygons) {
      if (pointInPolygon(x, y, region.polygon)) return region.id
    }
    return null
  }

  private buildTerrainMesh(): THREE.Mesh {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const count = width * height
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const uvs = new Float32Array(count * 2)
    const palette = {
      snow: new THREE.Color(COLORS.snow),
      rock: new THREE.Color(COLORS.rock),
      wet: new THREE.Color(COLORS.wetEarth),
      underwater: new THREE.Color(COLORS.underwater),
      biomes: Object.fromEntries(
        Object.entries(BIOME_HEX).map(([name, value]) => [name, new THREE.Color(value)])
      ) as Record<string, THREE.Color>,
    }
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        const x = (ix / (width - 1) - 0.5) * WORLD_SIZE
        const z = (iy / (height - 1) - 0.5) * WORLD_SIZE
        const elevation = elevationBytes[index] / 255
        const waterLevel = waterBytes[index] / 255
        const y = elevation * HEIGHT_SCALE
        positions[index * 3] = x
        positions[index * 3 + 1] = y
        positions[index * 3 + 2] = z
        uvs[index * 2] = ix / (width - 1)
        uvs[index * 2 + 1] = 1 - iy / (height - 1)

        const biomeName = terrainAtlas.biomes[biomeBytes[index]] ?? 'grassland'
        let color = (palette.biomes[biomeName] ?? palette.biomes.grassland).clone()
        // Deterministic tonal breakup keeps flat plains from reading as one painted sheet.
        const hash = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453
        const variation = 0.9 + (hash - Math.floor(hash)) * 0.2
        color.multiplyScalar(variation)
        const left = elevationBytes[iy * width + Math.max(0, ix - 1)] / 255
        const right = elevationBytes[iy * width + Math.min(width - 1, ix + 1)] / 255
        const up = elevationBytes[Math.max(0, iy - 1) * width + ix] / 255
        const down = elevationBytes[Math.min(height - 1, iy + 1) * width + ix] / 255
        // Same slope units as the Python `_slope_at` helper (width/200, not *width/2).
        const slope = Math.hypot(((right - left) * width) / 200, ((down - up) * height) / 200)
        color = colorMix(color, palette.rock, smoothstep(0.055, 0.15, slope))

        // Cheap neighborhood ambient occlusion: valleys darken, exposed ridges catch a little light.
        let surround = 0
        const samples: readonly [number, number][] = [
          [-3, 0],
          [3, 0],
          [0, -3],
          [0, 3],
          [-2, -2],
          [2, -2],
          [-2, 2],
          [2, 2],
          [-6, 0],
          [6, 0],
          [0, -6],
          [0, 6],
        ]
        for (const [ox, oy] of samples) {
          const sx = clamp(ix + ox, 0, width - 1)
          const sy = clamp(iy + oy, 0, height - 1)
          surround += elevationBytes[sy * width + sx] / 255
        }
        surround /= samples.length
        const valley = clamp((surround - elevation) / 0.038, 0, 1)
        const ridge = clamp((elevation - surround) / 0.038, 0, 1)
        color.multiplyScalar(1 - 0.3 * valley + 0.055 * ridge)
        color = colorMix(color, palette.snow, smoothstep(0.68, 0.79, elevation))

        let nearWater = false
        if (waterLevel <= 0) {
          for (const [ox, oy] of [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ] as const) {
            const sx = clamp(ix + ox, 0, width - 1)
            const sy = clamp(iy + oy, 0, height - 1)
            if (waterBytes[sy * width + sx] > 0) {
              nearWater = true
              break
            }
          }
          if (nearWater) color = colorMix(color, palette.wet, 0.3)
        }
        if (waterLevel > 0) {
          const depth = smoothstep(0, 0.12, waterLevel - elevation)
          color = colorMix(palette.underwater, color, 0.35 + 0.4 * (1 - depth))
        }
        colors[index * 3] = color.r
        colors[index * 3 + 1] = color.g
        colors[index * 3 + 2] = color.b
      }
    }
    const indices = new Uint32Array((width - 1) * (height - 1) * 6)
    let cursor = 0
    for (let iy = 0; iy < height - 1; iy++) {
      for (let ix = 0; ix < width - 1; ix++) {
        const a = iy * width + ix
        const b = a + 1
        const c = a + width
        const d = c + 1
        indices[cursor++] = a
        indices[cursor++] = c
        indices[cursor++] = b
        indices[cursor++] = b
        indices[cursor++] = c
        indices[cursor++] = d
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    geometry.computeVertexNormals()
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.02,
      flatShading: false,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'terrain'
    mesh.receiveShadow = true
    mesh.castShadow = true
    return mesh
  }

  private buildSkirt(): THREE.Mesh {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const positions: number[] = []
    const indices: number[] = []
    const edge = (
      aIndex: number,
      bIndex: number,
      aX: number,
      aZ: number,
      bX: number,
      bZ: number
    ) => {
      const ay = (elevationBytes[aIndex] / 255) * HEIGHT_SCALE
      const by = (elevationBytes[bIndex] / 255) * HEIGHT_SCALE
      const base = positions.length / 3
      positions.push(aX, ay, aZ, bX, by, bZ, aX, BASE_Y, aZ, bX, BASE_Y, bZ)
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
    }
    for (let ix = 0; ix < width - 1; ix++) {
      const x0 = (ix / (width - 1) - 0.5) * WORLD_SIZE
      const x1 = ((ix + 1) / (width - 1) - 0.5) * WORLD_SIZE
      edge(ix, ix + 1, x0, -HALF, x1, -HALF)
      const topRow = (height - 1) * width
      edge(topRow + ix, topRow + ix + 1, x0, HALF, x1, HALF)
    }
    for (let iy = 0; iy < height - 1; iy++) {
      const z0 = (iy / (height - 1) - 0.5) * WORLD_SIZE
      const z1 = ((iy + 1) / (height - 1) - 0.5) * WORLD_SIZE
      edge(iy * width, (iy + 1) * width, -HALF, z0, -HALF, z1)
      edge(iy * width + width - 1, (iy + 1) * width + width - 1, HALF, z0, HALF, z1)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const material = new THREE.MeshStandardMaterial({
      color: COLORS.slab,
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
    })
    return new THREE.Mesh(geometry, material)
  }

  private buildWaterMesh(): THREE.Mesh {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const count = width * height
    const surfaces = new Float32Array(count)
    const wetCells: number[] = []
    for (let index = 0; index < waterBytes.length; index++) {
      const level = waterBytes[index] / 255
      if (level <= 0) continue
      wetCells.push(index)
      const ix = index % width
      const iy = Math.floor(index / width)
      const corners = [
        iy * width + ix,
        iy * width + ix + 1,
        (iy + 1) * width + ix,
        (iy + 1) * width + ix + 1,
      ]
      for (const corner of corners) {
        if (level > surfaces[corner]) surfaces[corner] = level
      }
    }
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const shallow = new THREE.Color(COLORS.waterShallow)
    const deep = new THREE.Color(COLORS.waterDeep)
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        const x = (ix / (width - 1) - 0.5) * WORLD_SIZE
        const z = (iy / (height - 1) - 0.5) * WORLD_SIZE
        const level = surfaces[index]
        positions[index * 3] = x
        positions[index * 3 + 1] = level * HEIGHT_SCALE + 0.015
        positions[index * 3 + 2] = z
        const ground = elevationBytes[index] / 255
        const depth = clamp((level - ground) / 0.17, 0, 1)
        const color = shallow.clone().lerp(deep, smoothstep(0.05, 1, depth))
        const shimmer = 0.94 + 0.12 * (Math.sin(ix * 0.71 + iy * 0.37) * 0.5 + 0.5)
        color.multiplyScalar(shimmer)
        colors[index * 3] = color.r
        colors[index * 3 + 1] = color.g
        colors[index * 3 + 2] = color.b
      }
    }
    const indices = new Uint32Array(wetCells.length * 6)
    let cursor = 0
    for (const cell of wetCells) {
      const ix = cell % width
      const iy = Math.floor(cell / width)
      const a = iy * width + ix
      const b = a + 1
      const c = a + width
      const d = c + 1
      indices[cursor++] = a
      indices[cursor++] = c
      indices[cursor++] = b
      indices[cursor++] = b
      indices[cursor++] = c
      indices[cursor++] = d
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    geometry.computeVertexNormals()
    const material = new THREE.MeshPhongMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      shininess: 120,
      specular: 0xd4e5e8,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 1
    mesh.receiveShadow = true
    mesh.name = 'water'
    return mesh
  }

  private buildRiverMesh(): THREE.Mesh {
    const positions: number[] = []
    const indices: number[] = []
    for (const river of terrainAtlas.rivers) {
      const width = Math.max(0.16, river.width * 1.25)
      appendRibbon(positions, indices, river.points, width, 0.11, (x, y) => this.surfaceAtMap(x, y))
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const material = new THREE.MeshStandardMaterial({
      color: COLORS.river,
      roughness: 0.25,
      metalness: 0.06,
      emissive: COLORS.river,
      emissiveIntensity: 0.12,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'rivers'
    mesh.receiveShadow = true
    return mesh
  }

  private buildRoadsGroup(): THREE.Group {
    const group = new THREE.Group()
    group.name = 'roads'
    const casingPositions: number[] = []
    const casingIndices: number[] = []
    const roadsPositions: number[] = []
    const roadsIndices: number[] = []
    for (const road of terrainAtlas.roads) {
      const points = densify(road.points, 0.9)
      appendRibbon(
        casingPositions,
        casingIndices,
        points,
        0.86,
        0.08,
        (x, y) => this.surfaceAtMap(x, y),
        true
      )
      appendRibbon(
        roadsPositions,
        roadsIndices,
        points,
        0.54,
        0.14,
        (x, y) => this.surfaceAtMap(x, y),
        true
      )
    }
    group.add(meshFromRibbons(casingPositions, casingIndices, COLORS.roadCasing, 0.95))
    group.add(meshFromRibbons(roadsPositions, roadsIndices, COLORS.roadTop, 0.9))
    return group
  }

  private buildRailsGroup(): THREE.Group {
    const group = new THREE.Group()
    group.name = 'rails'
    const bedPositions: number[] = []
    const bedIndices: number[] = []
    const railPositions: number[] = []
    const railIndices: number[] = []
    for (const rail of terrainAtlas.rails) {
      const points = densify(rail.points, 1.0)
      appendRibbon(
        bedPositions,
        bedIndices,
        points,
        0.82,
        0.1,
        (x, y) => this.surfaceAtMap(x, y),
        true
      )
      for (const offset of [-0.22, 0.22]) {
        appendRibbon(
          railPositions,
          railIndices,
          points,
          0.1,
          0.16,
          (x, y) => this.surfaceAtMap(x, y),
          true,
          offset
        )
      }
    }
    group.add(meshFromRibbons(bedPositions, bedIndices, COLORS.railBed, 0.98))
    group.add(meshFromRibbons(railPositions, railIndices, COLORS.railSteel, 0.4, 0.7))
    return group
  }

  private buildRegionLines(): THREE.Group {
    const group = new THREE.Group()
    group.name = 'regions'
    const positions: number[] = []
    const indices: number[] = []
    for (const region of terrainAtlas.regions) {
      const points = region.polygon
      for (let index = 0; index < points.length; index++) {
        const a = points[index]
        const b = points[(index + 1) % points.length]
        const steps = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.8))
        const edgePoints: [number, number][] = []
        for (let step = 0; step <= steps; step++) {
          const t = step / steps
          edgePoints.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
        }
        appendRibbon(
          positions,
          indices,
          edgePoints,
          0.15,
          0.72,
          (x, y) => this.surfaceAtMap(x, y),
          true
        )
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const material = new THREE.MeshBasicMaterial({
      color: COLORS.regionLine,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 8
    group.add(mesh)
    return group
  }

  private buildFogMesh(): { mesh: THREE.Mesh; uniforms: { uReveal: { value: THREE.Texture } } } {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const positions = new Float32Array(width * height * 3)
    const uvs = new Float32Array(width * height * 2)
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        const x = (ix / (width - 1) - 0.5) * WORLD_SIZE
        const z = (iy / (height - 1) - 0.5) * WORLD_SIZE
        const elevation = (elevationBytes[index] / 255) * HEIGHT_SCALE
        const water = waterBytes[index] > 0 ? (waterBytes[index] / 255) * HEIGHT_SCALE : 0
        positions[index * 3] = x
        positions[index * 3 + 1] = Math.max(elevation, water) + 0.55
        positions[index * 3 + 2] = z
        uvs[index * 2] = ix / (width - 1)
        uvs[index * 2 + 1] = 1 - iy / (height - 1)
      }
    }
    const indices = new Uint32Array((width - 1) * (height - 1) * 6)
    let cursor = 0
    for (let iy = 0; iy < height - 1; iy++) {
      for (let ix = 0; ix < width - 1; ix++) {
        const a = iy * width + ix
        const b = a + 1
        const c = a + width
        const d = c + 1
        indices[cursor++] = a
        indices[cursor++] = c
        indices[cursor++] = b
        indices[cursor++] = b
        indices[cursor++] = c
        indices[cursor++] = d
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    const uniforms = { uReveal: { value: new THREE.Texture() } }
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uReveal: uniforms.uReveal,
        uFogColor: { value: new THREE.Color(COLORS.fog) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uReveal;
        uniform vec3 uFogColor;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        void main() {
          float reveal = texture2D(uReveal, vUv).r;
          float cloud = noise(vUv * vec2(38.0, 26.0)) * 0.72
            + noise(vUv * vec2(104.0, 72.0)) * 0.28;
          float broken = smoothstep(0.02, 0.6, reveal + (cloud - 0.5) * 0.16);
          float fog = 1.0 - broken;
          float alpha = fog * 0.9;
          if (alpha < 0.01) discard;
          vec3 color = mix(uFogColor * 0.7, uFogColor * 1.45, cloud);
          gl_FragColor = vec4(color, alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 6
    mesh.name = 'fog'
    return { mesh, uniforms }
  }

  updateReveal(state: RevealState): void {
    const size = 256
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d')
    if (!context) return
    context.fillStyle = state.clearAll ? '#fff' : '#000'
    context.fillRect(0, 0, size, size)
    if (!state.clearAll) {
      const toPixel = (value: number) => (value / 100) * size
      context.fillStyle = '#fff'
      context.strokeStyle = 'rgba(255,255,255,0.92)'
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.filter = 'blur(8px)'
      for (const route of state.revealedRoads) {
        const points = densify(route.points, 0.8)
        context.beginPath()
        for (let index = 0; index < points.length; index++) {
          const [x, y] = points[index]
          if (index === 0) context.moveTo(toPixel(x), toPixel(y))
          else context.lineTo(toPixel(x), toPixel(y))
        }
        context.lineWidth = 27
        context.stroke()
      }
      for (const place of state.knownPlaces) {
        const cx = toPixel(place.x)
        const cy = toPixel(place.y)
        const radius = place.home ? 46 : 38
        const gradient = context.createRadialGradient(cx, cy, 0, cx, cy, radius)
        gradient.addColorStop(0, 'rgba(255,255,255,1)')
        gradient.addColorStop(0.58, 'rgba(255,255,255,0.95)')
        gradient.addColorStop(0.82, 'rgba(255,255,255,0.55)')
        gradient.addColorStop(1, 'rgba(255,255,255,0)')
        context.fillStyle = gradient
        context.beginPath()
        context.arc(cx, cy, radius, 0, Math.PI * 2)
        context.fill()
      }
      context.filter = 'none'
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.flipY = true
    texture.colorSpace = THREE.NoColorSpace
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.needsUpdate = true
    this.revealTexture?.dispose()
    this.revealTexture = texture
    this.fogUniforms.uReveal.value = texture
    this.revealSize = size
    this.revealData = context.getImageData(0, 0, size, size).data
  }

  private isRevealedAt(x: number, y: number): boolean {
    if (!this.revealData || this.revealSize <= 0) return false
    const ix = clamp(Math.floor((x / 100) * this.revealSize), 0, this.revealSize - 1)
    const iy = clamp(Math.floor((y / 100) * this.revealSize), 0, this.revealSize - 1)
    return this.revealData[(iy * this.revealSize + ix) * 4] > 22
  }

  setLayerVisibility(layer: keyof LayerVisibility, visible: boolean): void {
    const object = this.layers.get(layer)
    if (object) object.visible = visible
    if (layer === 'fog') this.fogMesh.visible = visible
  }

  setOverlayItems(items: readonly OverlayAnchor[]): void {
    this.overlayItems.clear()
    for (const item of items) this.overlayItems.set(item.id, item)
  }

  setPreviewRoute(points: readonly [number, number][] | null): void {
    if (this.previewMesh) {
      this.scene.remove(this.previewMesh)
      this.previewMesh.geometry.dispose()
      const material = this.previewMesh.material
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else material.dispose()
      this.previewMesh = null
    }
    if (!points || points.length < 2) return
    const positions: number[] = []
    const indices: number[] = []
    const dense = densify([...points], 0.8)
    appendRibbon(positions, indices, dense, 0.44, 0.24, (x, y) => this.surfaceAtMap(x, y), true)
    const mesh = meshFromRibbons(positions, indices, COLORS.preview, 0.3, 0.95, true)
    mesh.renderOrder = 5
    this.previewMesh = mesh
    this.scene.add(mesh)
  }

  setRaidVisible(visible: boolean): void {
    if (!visible) {
      if (this.raidGroup) this.raidGroup.visible = false
      return
    }
    if (!this.raidGroup) {
      const vault = terrainAtlas.places.find((place) => place.id === 'vault-12')
      const home = terrainAtlas.places.find((place) => place.id === 'home')
      if (!vault || !home) return
      const points: THREE.Vector3[] = []
      const samples = 36
      for (let index = 0; index <= samples; index++) {
        const t = index / samples
        const x = vault.x + (home.x - vault.x) * t
        const y = vault.y + (home.y - vault.y) * t
        const [worldX, worldZ] = mapToWorld(x, y)
        const surface = this.surfaceAtMap(x, y)
        const arc = Math.sin(Math.PI * t) * 8.5
        points.push(new THREE.Vector3(worldX, surface + 0.9 + arc, worldZ))
      }
      const curve = new THREE.CatmullRomCurve3(points)
      const tube = new THREE.TubeGeometry(curve, 72, 0.16, 6, false)
      const material = new THREE.MeshBasicMaterial({ color: COLORS.raid })
      const group = new THREE.Group()
      group.add(new THREE.Mesh(tube, material))
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.36, 1.0, 8),
        new THREE.MeshBasicMaterial({ color: COLORS.raid })
      )
      head.position.copy(points[points.length - 1])
      const prev = points[points.length - 2]
      // Cone points along +Y by default; orient toward home.
      head.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        points[points.length - 1].clone().sub(prev).normalize()
      )
      group.add(head)
      this.raidGroup = group
      this.scene.add(group)
    }
    this.raidGroup.visible = true
  }

  resetView(topDown = false): void {
    if (topDown) {
      this.camera.position.set(0, 132, 42)
      this.controls.target.set(0, 3, 0)
    } else {
      this.camera.position.set(76, 78, 92)
      this.controls.target.set(0, 3.5, 0)
    }
    this.camera.lookAt(this.controls.target)
    this.controls.update()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.animationFrame)
    this.resizeObserver.disconnect()
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove)
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave)
    this.controls.removeEventListener('change', this.handleControlsChange)
    this.controls.dispose()
    this.revealTexture?.dispose()
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose()
        const material = object.material
        if (Array.isArray(material)) material.forEach((item) => item.dispose())
        else material.dispose()
      }
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth)
    const height = Math.max(1, this.container.clientHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private handleControlsChange = (): void => {
    this.hoverDirty = true
  }

  private handlePointerMove = (event: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    this.pointerInside = true
    this.hoverDirty = true
  }

  private handlePointerLeave = (): void => {
    this.pointerInside = false
    this.callbacks.onHover?.(null)
  }

  private updateHover(): void {
    if (!this.pointerInside) return
    if (!this.hoverDirty) return
    this.hoverDirty = false
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObject(this.terrainMesh, false)
    const hit = hits[0]
    if (!hit) {
      this.callbacks.onHover?.(null)
      return
    }
    const x = clamp(hit.point.x + HALF, 0, 100)
    const y = clamp(hit.point.z + HALF, 0, 100)
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
    if (!this.isRevealedAt(x, y)) {
      this.callbacks.onHover?.(null)
      return
    }
    const water = waterBytes[iy * width + ix] > 0
    this.callbacks.onHover?.({
      x,
      y,
      elevation: hit.point.y / HEIGHT_SCALE,
      water,
      biome: this.biomeAtMap(x, y),
      regionId: this.regionAtMap(x, y),
    })
  }

  private projectOverlays(): void {
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    const vector = new THREE.Vector3()
    this.callbacks.onProject?.('__frame__', 0, 0, false)
    for (const item of this.overlayItems.values()) {
      const [worldX, worldZ] = mapToWorld(item.x, item.y)
      const worldY = this.surfaceAtMap(item.x, item.y) + (item.lift ?? 1.1)
      vector.set(worldX, worldY, worldZ).project(this.camera)
      const visible =
        vector.z > -1 &&
        vector.z < 1 &&
        vector.x > -1.15 &&
        vector.x < 1.15 &&
        vector.y > -1.15 &&
        vector.y < 1.15
      const sx = (vector.x * 0.5 + 0.5) * width
      const sy = (-vector.y * 0.5 + 0.5) * height
      this.callbacks.onProject?.(item.id, sx, sy, visible)
    }
  }

  private animate = (): void => {
    if (this.disposed) return
    this.animationFrame = requestAnimationFrame(this.animate)
    this.controls.update()
    const target = this.controls.target
    target.x = clamp(target.x, -46, 46)
    target.y = clamp(target.y, 0, 14)
    target.z = clamp(target.z, -46, 46)
    this.updateHover()
    this.projectOverlays()
    this.renderer.render(this.scene, this.camera)
  }
}

interface TerrainAtlasRegionPolygon {
  id: string
  polygon: [number, number][]
}

function pointInPolygon(x: number, y: number, polygon: [number, number][]): boolean {
  let inside = false
  let previous = polygon.length - 1
  for (let index = 0; index < polygon.length; index++) {
    const [xi, yi] = polygon[index]
    const [xj, yj] = polygon[previous]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside
    }
    previous = index
  }
  return inside
}

function densify(points: readonly [number, number][], spacing: number): [number, number][] {
  if (points.length < 2) return points.map((point) => [point[0], point[1]])
  const result: [number, number][] = []
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[index - 1] ?? points[index]
    const p1 = points[index]
    const p2 = points[index + 1]
    const p3 = points[index + 2] ?? p2
    const distance = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
    const steps = Math.max(1, Math.ceil(distance / spacing))
    for (let step = 0; step < steps; step++) {
      const t = step / steps
      const t2 = t * t
      const t3 = t2 * t
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      result.push([x, y])
    }
  }
  result.push([points[points.length - 1][0], points[points.length - 1][1]])
  return result
}

function appendRibbon(
  positions: number[],
  indices: number[],
  points: readonly [number, number][],
  width: number,
  lift: number,
  surface: (x: number, y: number) => number,
  smooth = false,
  lateralOffset = 0
): void {
  if (points.length < 2) return
  const heights = points.map(([x, y]) => surface(x, y))
  if (smooth) {
    for (let pass = 0; pass < 2; pass++) {
      const copy = [...heights]
      for (let index = 1; index < heights.length - 1; index++) {
        heights[index] = (copy[index - 1] + copy[index] * 2 + copy[index + 1]) / 4
      }
    }
  }
  const base = positions.length / 3
  for (let index = 0; index < points.length; index++) {
    const [x, y] = points[index]
    const prev = points[Math.max(0, index - 1)]
    const next = points[Math.min(points.length - 1, index + 1)]
    let tx = next[0] - prev[0]
    let ty = next[1] - prev[1]
    const length = Math.hypot(tx, ty) || 1
    tx /= length
    ty /= length
    const nx = -ty
    const ny = tx
    const [worldX, worldZ] = mapToWorld(x, y)
    const centerY = heights[index] + lift
    const half = width / 2
    positions.push(
      worldX + nx * (lateralOffset - half),
      centerY,
      worldZ + ny * (lateralOffset - half)
    )
    positions.push(
      worldX + nx * (lateralOffset + half),
      centerY,
      worldZ + ny * (lateralOffset + half)
    )
  }
  for (let index = 0; index < points.length - 1; index++) {
    const a = base + index * 2
    const b = a + 1
    const c = a + 2
    const d = a + 3
    indices.push(a, c, b, b, c, d)
  }
}

function meshFromRibbons(
  positions: number[],
  indices: number[],
  color: number,
  roughness = 0.95,
  opacity = 1,
  unlit = false
): THREE.Mesh {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const material = unlit
    ? new THREE.MeshBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness: 0.04,
        transparent: opacity < 1,
        opacity,
        side: THREE.DoubleSide,
      })
  return new THREE.Mesh(geometry, material)
}

export { TerrainScene }
