import { Caravans } from './caravans'
import { attachSettlementEffects } from '../terrain/settlementEffects'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import landmarkUrl from './landmarks/atlas.glb?url'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type {
  TerrainAtlas,
  TerrainDataset,
  TerrainPlace,
  TerrainRoute,
  TerrainTerritory,
} from '../terrain/contract'
import {
  DETAIL_ASSETS,
  DETAIL_FOOTPRINTS,
  DETAIL_KINDS,
  type DetailKind,
  sceneryRadius,
  palette as sceneryPalette,
} from '../terrain/assets'
import { mergePainted, paintGeometry } from '../terrain/assets/painting'
import { THEME_SCENERY, THEMED_GEOMETRY_BUILDERS } from '../terrain/assets/themed'

const HEIGHT_SCALE = 18
const BASE_Y = -2.5
/** How far baked scenery leans north per unit of its height. */
const BAKE_LEAN = 0.75

/** Whether the grid square whose top-left vertex is (ix, iy) lies fully on generated land. */
function landQuad(voidBytes: Uint8Array | undefined, width: number, ix: number, iy: number) {
  if (!voidBytes) return true
  const a = iy * width + ix
  return !(voidBytes[a] || voidBytes[a + 1] || voidBytes[a + width] || voidBytes[a + width + 1])
}

function swampAt(center: TerrainDataset['swampCenter'], x: number, y: number) {
  return center ? 1 - smoothstep(4.4, 7.8, Math.hypot(x - center.x, y - center.y)) : 0
}

function surveyedTerritories(
  territories: readonly TerrainTerritory[],
  known: readonly TerrainPlace[]
) {
  return territories.flatMap(({ id, kind, radius }, index) => {
    const place = known.find((site) => site.id === id)
    return place && radius ? [{ index, kind, place, radius }] : []
  })
}
const naturalKinds = [
  'tree',
  'bush',
  'rock',
  'deadTree',
  'cypress',
  'reeds',
  'lilies',
  'charredPine',
  'snowPine',
] as const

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
  ash: 0x5a554e,
  scorch: 0x2d2823,
  glass: 0x4f8b7c,
  toxic: 0x6da652,
}

interface RoadClassStyle {
  casingWidth: number
  topWidth: number
  casingLift: number
  topLift: number
  casingColor: number
  topColor: number
  centerWidth?: number
  centerLift?: number
  centerColor?: number
}

const ROAD_CLASS_STYLES: Record<string, RoadClassStyle> = {
  highway: {
    casingWidth: 1.12,
    topWidth: 0.82,
    casingLift: 0.05,
    topLift: 0.105,
    casingColor: 0x37342f,
    topColor: 0x57534b,
    centerWidth: 0.065,
    centerLift: 0.125,
    centerColor: 0xa89b63,
  },
  regional: {
    casingWidth: 0.86,
    topWidth: 0.6,
    casingLift: 0.05,
    topLift: 0.1,
    casingColor: 0x494237,
    topColor: 0x827866,
  },
  local: {
    casingWidth: 0.58,
    topWidth: 0.4,
    casingLift: 0.048,
    topLift: 0.092,
    casingColor: 0x6d5d45,
    topColor: 0xb19a71,
  },
  trail: {
    casingWidth: 0.3,
    topWidth: 0.2,
    casingLift: 0.045,
    topLift: 0.075,
    casingColor: 0x5e5140,
    topColor: 0x887657,
  },
}

const ROAD_CLASS_PRIORITY: Record<string, number> = {
  trail: 0,
  local: 1,
  regional: 2,
  highway: 3,
}

function routeRoadClass(route: TerrainRoute): string {
  if (route.roadClass && ROAD_CLASS_STYLES[route.roadClass]) return route.roadClass
  return route.kind === 'trail' ? 'trail' : 'local'
}

export interface TerrainSceneCallbacks {
  onCaravan?: (available: boolean, following: boolean) => void
  editCapacity?: number
  onProject?: (id: string, x: number, y: number, visible: boolean) => void
  onHover?: (info: HoverInfo | null) => void
  onCameraDistance?: (distance: number) => void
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
  details: boolean
  contours: boolean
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

function seededRandom(seed: string): () => number {
  let state = 2166136261
  for (let index = 0; index < seed.length; index++) {
    state = Math.imul(state ^ seed.charCodeAt(index), 16777619)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const COUNTRY_ROAD_SCALE = 0.72

// Keep the full-width clearance corridor for bends and the original bridge decks.
export function countryRoadProfile(
  line: readonly [number, number][],
  nearWater: (x: number, y: number) => boolean
) {
  const [x0, y0] = line[0]
  const phase = x0 * 1.37 + y0 * 2.13
  const distances = [0]
  const room = line.map(([x, y], i) =>
    i === 0 || i === line.length - 1 || nearWater(x, y) ? 0 : Infinity
  )
  for (let i = 1; i < line.length; i++) {
    const step = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])
    distances.push(distances[i - 1] + step)
    room[i] = Math.min(room[i], room[i - 1] + step)
  }
  for (let i = line.length - 2; i >= 0; i--) {
    room[i] = Math.min(room[i], room[i + 1] + (distances[i + 1] - distances[i]))
  }
  const scales: number[] = []
  const points = line.map(([x, y], i): [number, number] => {
    const t = distances[i]
    const fade = smoothstep(0.3, 1.65, room[i])
    scales.push(
      COUNTRY_ROAD_SCALE +
        fade * (0.06 * Math.sin(2.1 * t + phase) + 0.035 * Math.sin(3.7 * t - phase))
    )
    if (!fade) return [x, y]
    const dx = line[i + 1][0] - line[i - 1][0]
    const dy = line[i + 1][1] - line[i - 1][1]
    const bend = fade * (0.16 * Math.sin(1.23 * t + phase) + 0.06 * Math.sin(2.38 * t - phase))
    const offset = bend / (Math.hypot(dx, dy) || 1)
    return [x - dy * offset, y + dx * offset]
  })
  return { points, scales }
}

export interface RouteFootprintCorridor {
  ax: number
  ay: number
  bx: number
  by: number
  clearance: number
}

export interface RouteFootprintZone {
  x: number
  y: number
  radius: number
}

export const RIVER_BANK_MARGIN = 0.18

/** Dry-land footprints also avoid river ribbon centerlines plus their half-width and bank margin. */
export function buildRiverFootprintCorridors(
  atlas: Pick<TerrainAtlas, 'rivers'>
): RouteFootprintCorridor[] {
  return buildRiverSegments(atlas).map((segment) => ({
    ax: segment.ax,
    ay: segment.ay,
    bx: segment.bx,
    by: segment.by,
    clearance: segment.half + RIVER_BANK_MARGIN,
  }))
}

function roadFootprintClearance(route: TerrainRoute): number {
  const style =
    ROAD_CLASS_STYLES[routeRoadClass(route)] ?? ROAD_CLASS_STYLES.local ?? ROAD_CLASS_STYLES.highway
  return (style?.casingWidth ?? 0.6) / 2 + 0.18
}

export function buildRouteFootprintCorridors(
  roads: readonly TerrainRoute[],
  rails: readonly TerrainRoute[],
  routePieces: (
    dense: [number, number][],
    route: TerrainRoute
  ) => readonly { kind: string; points: readonly [number, number][] }[]
): { corridors: RouteFootprintCorridor[]; zones: RouteFootprintZone[] } {
  const corridors: RouteFootprintCorridor[] = []
  const zones: RouteFootprintZone[] = []
  const addRoute = (route: TerrainRoute, clearance: number) => {
    const dense = densify(route.points, 0.28)
    for (let index = 1; index < dense.length; index++) {
      const a = dense[index - 1]
      const b = dense[index]
      corridors.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], clearance })
    }
    for (const piece of routePieces(dense, route)) {
      if (piece.kind === 'tunnel' || piece.kind === 'bridge') {
        const first = piece.points[0]
        const last = piece.points[piece.points.length - 1]
        if (!first || !last) continue
        const radius = piece.kind === 'tunnel' ? 2.1 : 1.45
        zones.push({ x: first[0], y: first[1], radius }, { x: last[0], y: last[1], radius })
      }
    }
  }
  for (const route of roads) addRoute(route, roadFootprintClearance(route))
  for (const route of rails) addRoute(route, 0.6)
  return { corridors, zones }
}

function segmentIntersectsAabb(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  halfWidth: number,
  halfDepth: number
): boolean {
  let tMin = 0
  let tMax = 1
  const dx = bx - ax
  const dz = bz - az
  if (Math.abs(dx) < 1e-9) {
    if (ax < -halfWidth || ax > halfWidth) return false
  } else {
    let t1 = (-halfWidth - ax) / dx
    let t2 = (halfWidth - ax) / dx
    if (t1 > t2) [t1, t2] = [t2, t1]
    tMin = Math.max(tMin, t1)
    tMax = Math.min(tMax, t2)
    if (tMin > tMax) return false
  }
  if (Math.abs(dz) < 1e-9) {
    if (az < -halfDepth || az > halfDepth) return false
  } else {
    let t1 = (-halfDepth - az) / dz
    let t2 = (halfDepth - az) / dz
    if (t1 > t2) [t1, t2] = [t2, t1]
    tMin = Math.max(tMin, t1)
    tMax = Math.min(tMax, t2)
    if (tMin > tMax) return false
  }
  return true
}

/**
 * Checks a rotated, scaled footprint against densified road/rail corridors and
 * bridge/portal exclusion zones. Local +x maps to (cos r, -sin r) in map x/y.
 */
export function footprintClearOfRoutes(
  x: number,
  y: number,
  rotation: number,
  kind: DetailKind,
  scale: number,
  corridors: readonly RouteFootprintCorridor[],
  zones: readonly RouteFootprintZone[] = []
): boolean {
  const footprint = DETAIL_FOOTPRINTS[kind]
  if (!footprint) return true
  const halfWidth = footprint.halfWidth * scale
  const halfDepth = footprint.halfDepth * scale
  const maxRadius = Math.hypot(halfWidth, halfDepth)
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  const toLocal = (px: number, py: number): [number, number] => {
    const dx = px - x
    const dy = py - y
    return [dx * cos - dy * sin, dx * sin + dy * cos]
  }
  for (const zone of zones) {
    if (
      Math.abs(zone.x - x) > maxRadius + zone.radius ||
      Math.abs(zone.y - y) > maxRadius + zone.radius
    ) {
      continue
    }
    const [lx, lz] = toLocal(zone.x, zone.y)
    const closestX = clamp(lx, -halfWidth, halfWidth)
    const closestZ = clamp(lz, -halfDepth, halfDepth)
    if (Math.hypot(lx - closestX, lz - closestZ) <= zone.radius) return false
  }
  for (const segment of corridors) {
    const margin = maxRadius + segment.clearance
    if (
      x < Math.min(segment.ax, segment.bx) - margin ||
      x > Math.max(segment.ax, segment.bx) + margin ||
      y < Math.min(segment.ay, segment.by) - margin ||
      y > Math.max(segment.ay, segment.by) + margin
    ) {
      continue
    }
    const [ax, az] = toLocal(segment.ax, segment.ay)
    const [bx, bz] = toLocal(segment.bx, segment.by)
    if (
      segmentIntersectsAabb(
        ax,
        az,
        bx,
        bz,
        halfWidth + segment.clearance,
        halfDepth + segment.clearance
      )
    ) {
      return false
    }
  }
  return true
}

export interface DetailItem {
  x: number
  y: number
  rotation: number
  scale: number
  shade: number
  accessSpur?: [number, number][]
}

interface DetailSpec {
  kind: DetailKind
  mesh: THREE.InstancedMesh
  items: DetailItem[]
}

interface RiverSegment {
  ax: number
  ay: number
  bx: number
  by: number
  half: number
}

interface RoutePiece {
  kind: 'land' | 'bridge' | 'tunnel'
  points: [number, number][]
  heights?: number[]
}

interface TunnelPortal {
  x: number
  y: number
  dx: number
  dy: number
}

function buildPortalFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paintGeometry(new THREE.BoxGeometry(0.42, 1.34, 0.74).translate(-0.83, 0.58, 0), 0xa39b8d),
    paintGeometry(new THREE.BoxGeometry(0.42, 1.34, 0.74).translate(0.83, 0.58, 0), 0xa39b8d),
    paintGeometry(new THREE.BoxGeometry(2.08, 0.4, 0.8).translate(0, 1.34, 0), 0xb8b0a0),
    paintGeometry(new THREE.BoxGeometry(2.34, 0.15, 0.92).translate(0, 1.61, 0), 0x958d80),
    paintGeometry(new THREE.BoxGeometry(0.56, 0.2, 0.86).translate(-0.83, 0.1, 0.02), 0x7c756a),
    paintGeometry(new THREE.BoxGeometry(0.56, 0.2, 0.86).translate(0.83, 0.1, 0.02), 0x7c756a),
    paintGeometry(
      new THREE.BoxGeometry(0.24, 1.02, 1.5).rotateY(Math.PI / 6).translate(-1.16, 0.36, 0.38),
      0x8b8376
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.24, 1.02, 1.5).rotateY(-Math.PI / 6).translate(1.16, 0.36, 0.38),
      0x8b8376
    ),
  ]
  for (let stripe = 0; stripe < 7; stripe++) {
    parts.push(
      paintGeometry(
        new THREE.BoxGeometry(0.26, 0.17, 0.06).translate(-0.78 + stripe * 0.26, 1.34, 0.42),
        stripe % 2 === 0 ? 0xc9a43c : 0x26231e
      )
    )
  }
  return mergePainted(parts)
}

const bankMargin = 0.08
const channelWidth = (width: number) => Math.max(0.16, width * 1.25)

// Keep the generator's headwaters and confluences fixed. The corner offset fits
// inside the buffer already reserved by bridge and building placement.
export function riverProfile(line: readonly [number, number][]) {
  const points = line.map(([x, y], i): [number, number] => {
    if (!i || i === line.length - 1) return [x, y]
    const dx = (line[i - 1][0] + line[i + 1][0] - 2 * x) * 0.25
    const dy = (line[i - 1][1] + line[i + 1][1] - 2 * y) * 0.25
    const scale = bankMargin / Math.max(bankMargin, Math.hypot(dx, dy))
    return [x + scale * dx, y + scale * dy]
  })
  const flow: number[] = []
  let distance = 0
  const scales = points.map(([x, y], i) => {
    if (i) distance += Math.hypot(x - points[i - 1][0], y - points[i - 1][1])
    flow.push(-1, distance, 1, distance)
    return 0.934 + 0.066 * Math.sin(distance * 2.3 + points[0][0])
  })
  return { points, flow, scales }
}

function buildRiverSegments({ rivers }: Pick<TerrainAtlas, 'rivers'>): RiverSegment[] {
  const segments: RiverSegment[] = []
  for (const river of rivers) {
    const half = channelWidth(river.width) / 2 + bankMargin
    for (let index = 1; index < river.points.length; index++) {
      const a = river.points[index - 1]
      const b = river.points[index]
      segments.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], half })
    }
  }
  return segments
}

export function buildWaterGeometry(dataset: TerrainDataset) {
  const {
    terrainAtlas,
    elevationBytes,
    waterBytes,
    contaminationAt,
    swampCenter,
    size,
    voidBytes,
  } = dataset
  const half = size / 2
  // A W × H raster of water cells needs (W+1) × (H+1) corner vertices.
  const width = terrainAtlas.width + 1
  const height = terrainAtlas.height + 1
  const count = width * height
  const surfaces = new Float32Array(count)
  const wetCells: number[] = []
  for (let index = 0; index < waterBytes.length; index++) {
    if (voidBytes?.[index]) continue
    const level = waterBytes[index] / 255
    if (level <= 0) continue
    const start = index + Math.floor(index / terrainAtlas.width)
    wetCells.push(start)
    for (const corner of [start, start + 1, start + width, start + width + 1]) {
      if (level > surfaces[corner]) surfaces[corner] = level
    }
  }
  const positions = new Float32Array(count * 3)
  const swamp = new Float32Array(count)
  const depths = new Float32Array(count)
  const contamination = new Float32Array(count)
  for (let iy = 0; iy < height; iy++) {
    for (let ix = 0; ix < width; ix++) {
      const index = iy * width + ix
      const x = (ix / (width - 1) - 0.5) * size
      const z = (iy / (height - 1) - 0.5) * size
      const level = surfaces[index]
      if (level) swamp[index] = swampAt(swampCenter, x + half, z + half)
      positions[index * 3] = x
      positions[index * 3 + 1] = level * HEIGHT_SCALE + 0.015
      positions[index * 3 + 2] = z
      const sample = Math.min(iy, height - 2) * terrainAtlas.width + Math.min(ix, width - 2)
      const ground = elevationBytes[sample] / 255
      depths[index] = clamp((level - ground) / 0.17, 0, 1)
      contamination[index] = contaminationAt(x + half, z + half)
    }
  }
  const indices = new Uint32Array(wetCells.length * 6)
  let cursor = 0
  for (const a of wetCells) {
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
  geometry.setAttribute('aSwamp', new THREE.BufferAttribute(swamp, 1))
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1))
  geometry.setAttribute('aContamination', new THREE.BufferAttribute(contamination, 1))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()

  return geometry
}

class TerrainScene {
  /** Settles once the modelled landmarks have replaced their stand-ins. */
  readonly landmarksReady: Promise<void>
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
  private revealClearAll = false
  private fogVisible = true
  private terrainMaterial: THREE.MeshStandardMaterial | null = null
  private contoursEnabled = false
  private readonly waterTimeUniform = new THREE.Uniform(0)
  private readonly territoryMode = new THREE.Uniform(false)
  private readonly territoryZones: THREE.Vector4[]

  showTerritories(enabled: boolean) {
    this.territoryMode.value = enabled
  }
  private readonly detailGroup = new THREE.Group()
  private readonly roadClassGroups = new Map<string, THREE.Group>()
  private regionLineMaterial: THREE.MeshBasicMaterial | null = null
  private readonly vaultSpurGroup = new THREE.Group()
  private readonly vaultSpurs = new Map<DetailItem, THREE.Mesh>()
  private detailSpecs: DetailSpec[] = []
  private scenery: NonNullable<TerrainAtlas['scenery']>
  private cursor?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>
  private readonly startTime = performance.now()
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly caravans: Caravans
  private following: ReturnType<Caravans['nextTarget']>
  private previousCaravan?: THREE.Vector3
  private readonly isCaravanRevealed = (x: number, z: number) =>
    this.isRevealedAt(x + this.half, z + this.half)
  private readonly stopFollowing = () => {
    this.following = undefined
  }
  private readonly updateEffects: ReturnType<typeof attachSettlementEffects>
  private previewMesh: THREE.Mesh | null = null
  private raidGroup: THREE.Group | null = null
  private animationFrame = 0

  private get size() {
    return this.dataset.size
  }
  private get half() {
    return this.dataset.size / 2
  }
  private mapToWorld(x: number, y: number): [number, number] {
    return [x - this.half, y - this.half]
  }

  private pointerInside = false
  private hoverDirty = false
  private disposed = false
  private lastReportedDistance = -1
  private readonly regionPolygons: TerrainAtlasRegionPolygon[]
  private readonly riverSegments: RiverSegment[]

  constructor(
    container: HTMLElement,
    private readonly dataset: TerrainDataset,
    callbacks: TerrainSceneCallbacks = {}
  ) {
    const { terrainAtlas } = dataset
    // One spare slot keeps the shader's uniform arrays valid in a world without territories.
    this.territoryZones = Array.from(
      { length: Math.max(1, dataset.territories.length) },
      () => new THREE.Vector4(0, 0, 0, 0)
    )
    this.scenery = terrainAtlas.scenery ?? []
    this.riverSegments = buildRiverSegments(terrainAtlas)
    this.container = container
    this.callbacks = callbacks
    this.regionPolygons = terrainAtlas.regions.map((region) => ({
      id: region.id,
      polygon: region.polygon,
    }))
    this.scene.background = new THREE.Color(COLORS.background)
    this.scene.fog = new THREE.Fog(COLORS.background, 2.1 * dataset.size, 3.6 * dataset.size)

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
    // The sun and terrain are static; bake the shadow map once and refresh it only
    // when detail instances are culled/revealed or a layer toggles.
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = true
    this.renderer.domElement.className = 'terrain-canvas'
    container.appendChild(this.renderer.domElement)

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.2, 4.2 * dataset.size)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.085
    this.controls.rotateSpeed = 0.55
    this.controls.zoomSpeed = 0.8
    this.controls.panSpeed = 0.8
    this.controls.minDistance = 7
    this.controls.maxDistance = 2.25 * dataset.size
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

    const tracks = new Map<string, THREE.Vector3[]>()
    const roadsGroup = this.buildRoadsGroup(tracks)
    this.caravans = new Caravans(dataset.caravanLoops?.(tracks) ?? [])
    this.detailGroup.add(this.caravans)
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

    this.buildDetailScatter()
    this.updateEffects = attachSettlementEffects(this.detailSpecs)
    this.landmarksReady = this.loadLandmarks().catch((error) => {
      console.warn('Terrain atlas using procedural landmarks after GLB load failure', error)
    })
    this.buildVaultSpurs()
    const trails = this.roadClassGroups.get('trail') ?? roadsGroup
    trails.add(this.vaultSpurGroup)
    this.scene.add(this.detailGroup)
    this.updateReveal({ knownPlaces: [], revealedRoads: [] })

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove)
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave)
    this.controls.addEventListener('start', this.stopFollowing)
    this.controls.addEventListener('change', this.handleControlsChange)
    this.animate()
  }

  private readonly inspectionLight = new THREE.DirectionalLight(0xfff6eb, 0)

  private setupLights(): void {
    const hemisphere = new THREE.HemisphereLight(COLORS.sky, COLORS.ground, 0.68)
    this.scene.add(hemisphere)
    const sun = new THREE.DirectionalLight(COLORS.sun, 3.35)
    // Everything about the sun's shadow box follows the world's size.
    const scale = this.size / 100
    sun.position.set(-74, 58, 48).multiplyScalar(scale)
    sun.castShadow = true
    sun.shadow.mapSize.setScalar(scale > 1 ? 4096 : 2048)
    sun.shadow.camera.left = -76 * scale
    sun.shadow.camera.right = 76 * scale
    sun.shadow.camera.top = 76 * scale
    sun.shadow.camera.bottom = -76 * scale
    sun.shadow.camera.near = 5 * scale
    sun.shadow.camera.far = 230 * scale
    sun.shadow.bias = -0.0007
    sun.shadow.normalBias = 0.09
    this.scene.add(sun)
    const fill = new THREE.DirectionalLight(COLORS.fill, 0.26)
    fill.position.set(58, 32, -50)
    this.scene.add(fill, this.inspectionLight, this.inspectionLight.target)
  }

  private heightAtMap(x: number, y: number): number {
    const { terrainAtlas, elevationBytes } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const fx = clamp((x / this.size) * (width - 1), 0, width - 1)
    const fy = clamp((y / this.size) * (height - 1), 0, height - 1)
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
    const { terrainAtlas, waterBytes } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
    const level = waterBytes[iy * width + ix]
    return level <= 0 ? 0 : (level / 255) * HEIGHT_SCALE
  }

  private surfaceAtMap(x: number, y: number): number {
    return Math.max(this.heightAtMap(x, y), this.waterAtMap(x, y))
  }

  private biomeAtMap(x: number, y: number): string {
    const { terrainAtlas, biomeBytes } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
    return terrainAtlas.biomes[biomeBytes[iy * width + ix]] ?? 'wasteland'
  }

  private regionAtMap(x: number, y: number): string | null {
    for (const region of this.regionPolygons) {
      if (pointInPolygon(x, y, region.polygon)) return region.id
    }
    return null
  }

  private buildTerrainMesh(): THREE.Mesh {
    const {
      terrainAtlas,
      elevationBytes,
      waterBytes,
      biomeBytes,
      hazardZones,
      contaminationAt,
      territories,
    } = this.dataset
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
      ash: new THREE.Color(COLORS.ash),
      scorch: new THREE.Color(COLORS.scorch),
      glass: new THREE.Color(COLORS.glass),
      biomes: Object.fromEntries(
        Object.entries(BIOME_HEX).map(([name, value]) => [name, new THREE.Color(value)])
      ) as Record<string, THREE.Color>,
    }
    const blastZones = hazardZones.filter((zone) => zone.kind === 'blast')
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        const x = (ix / (width - 1) - 0.5) * this.size
        const z = (iy / (height - 1) - 0.5) * this.size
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
        const hashNoise = hash - Math.floor(hash)
        const variation = 0.9 + hashNoise * 0.2
        color.multiplyScalar(variation)
        const left = elevationBytes[iy * width + Math.max(0, ix - 1)] / 255
        const right = elevationBytes[iy * width + Math.min(width - 1, ix + 1)] / 255
        const up = elevationBytes[Math.max(0, iy - 1) * width + ix] / 255
        const down = elevationBytes[Math.min(height - 1, iy + 1) * width + ix] / 255
        // Same slope units as the Python `_slope_at` helper (width/200, not *width/2).
        const slope = Math.hypot(
          ((right - left) * width) / (2 * this.size),
          ((down - up) * height) / (2 * this.size)
        )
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
        const mapX = (ix / (width - 1)) * this.size
        const mapY = (iy / (height - 1)) * this.size
        const hazard = contaminationAt(mapX, mapY)
        if (hazard > 0.12) {
          const ashAmount = smoothstep(0.12, 0.56, hazard)
          color = colorMix(color, palette.ash, ashAmount * 0.78)
          const scorchAmount = smoothstep(0.34, 0.9, hazard)
          color = colorMix(color, palette.scorch, scorchAmount * 0.58)
          for (const zone of blastZones) {
            const distance = Math.hypot(mapX - zone.x, mapY - zone.y)
            if (distance >= zone.radius) continue
            const relative = 1 - distance / zone.radius
            const ringWave = 0.5 + 0.5 * Math.sin(distance * 2.35 + hashNoise * 1.5)
            const ring = Math.pow(ringWave, 5) * smoothstep(0.05, 0.16, relative)
            color = colorMix(color, palette.scorch, Math.min(1, ring * 0.72))
            const paleRing = Math.pow(1 - ringWave, 5) * smoothstep(0.07, 0.2, relative)
            color = colorMix(color, palette.ash, Math.min(1, paleRing * 0.36))
            const glassMask = smoothstep(0.64, 0.98, relative) * 0.52
            color = colorMix(color, palette.glass, glassMask)
          }
        }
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
        if (!landQuad(this.dataset.voidBytes, width, ix, iy)) continue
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
    geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, cursor), 1))
    geometry.computeVertexNormals()
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.02,
      flatShading: false,
    })
    const contoursConstant = this.contoursEnabled ? '1.0' : '0.0'
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTerritories = this.territoryMode
      shader.uniforms.uZones = { value: this.territoryZones }
      shader.uniforms.uTints = {
        value: this.territoryZones.map((_, i) => new THREE.Color(territories[i]?.color ?? 0)),
      }
      shader.uniforms.uSeconds = this.waterTimeUniform
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vTerrainWorld;
varying float vTerrainSteep;
varying float vTerrainElev;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vTerrainElev = position.y;
vTerrainSteep = 1.0 - clamp(normal.y, 0.0, 1.0);`
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform bool uTerritories;
uniform float uSeconds;
uniform vec4 uZones[${this.territoryZones.length}];
uniform vec3 uTints[${this.territoryZones.length}];
const float CONTOURS = ${contoursConstant};
varying vec3 vTerrainWorld;
varying float vTerrainSteep;
varying float vTerrainElev;
float terrainHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float terrainNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(terrainHash(i), terrainHash(i + vec2(1.0, 0.0)), f.x),
    mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float terrainFbm(vec2 p) {
  return terrainNoise(p) * 0.58 + terrainNoise(p * 2.07 + 11.3) * 0.28 + terrainNoise(p * 4.1 + 5.7) * 0.14;
}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  float grainA = terrainFbm(vTerrainWorld.xz * 0.55);
  float grainB = terrainFbm(vTerrainWorld.xz * 2.7 + 13.7);
  float steep = smoothstep(0.16, 0.5, vTerrainSteep);
  float strata = 0.5 + 0.5 * sin(vTerrainWorld.y * 2.8 + grainA * 6.0);
  diffuseColor.rgb *= 0.9 + 0.14 * grainA + 0.06 * grainB;
  diffuseColor.rgb *= mix(
    vec3(1.0),
    vec3(0.94, 0.91, 0.85) * (0.84 + 0.22 * strata),
    steep
  );
  float contourCoord = vTerrainElev * 0.8;
  float contourFract = fract(contourCoord);
  float edgeDistance = min(contourFract, 1.0 - contourFract);
  float contourWidth = fwidth(contourCoord) * 2.0 + 0.0015;
  float contourLine = 1.0 - smoothstep(0.0, contourWidth, edgeDistance);
  diffuseColor.rgb = mix(
    diffuseColor.rgb,
    vec3(0.97, 0.9, 0.7),
    CONTOURS * contourLine * 0.62
  );
}`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
for (int i=0; i<${this.territoryZones.length}; ++i) {
  vec4 zone = uZones[i];
  if (zone.w < 0.0 || zone.z <= 0.0 || (!uTerritories && zone.w == 0.0)) continue;
  vec2 p = vTerrainWorld.xz - zone.xy;
  float r = length(p) / zone.z;
  if (r > 1.3) continue;
  float edge = r + (terrainFbm(p * 0.25) - 0.5) * 0.44;
  if (zone.w > 0.0) {
    float dust = terrainFbm(p * 0.49 + vec2(0.07, 0.028) * uSeconds);
    float fallout = (1.0 - smoothstep(0.08,1.0,edge)) * smoothstep(0.24,0.76,dust);
    totalEmissiveRadiance += vec3(0.35,0.49,0.047) * fallout;
  }
  if (uTerritories) {
    float width = max(fwidth(edge),0.012);
    float rim = 1.0 - smoothstep(width,2.2*width,abs(edge-1.0));
    totalEmissiveRadiance += uTints[i] * (0.19 * (1.0-smoothstep(0.85,1.0,edge)) + 0.68 * rim);
  }
}`
        )
    }
    material.customProgramCacheKey = () =>
      `terrain-detail-v2-${this.contoursEnabled ? 'contours' : 'plain'}`
    this.terrainMaterial = material
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'terrain'
    mesh.receiveShadow = true
    mesh.castShadow = true
    return mesh
  }

  private buildSkirt(): THREE.Mesh {
    const { terrainAtlas, elevationBytes, voidBytes } = this.dataset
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
    const land = (ix: number, iy: number) =>
      ix >= 0 && iy >= 0 && ix < width - 1 && iy < height - 1 && landQuad(voidBytes, width, ix, iy)
    for (let iy = 0; iy < height - 1; iy++) {
      const z0 = (iy / (height - 1) - 0.5) * this.size
      const z1 = ((iy + 1) / (height - 1) - 0.5) * this.size
      for (let ix = 0; ix < width - 1; ix++) {
        if (!land(ix, iy)) continue
        const x0 = (ix / (width - 1) - 0.5) * this.size
        const x1 = ((ix + 1) / (width - 1) - 0.5) * this.size
        const a = iy * width + ix
        if (!land(ix, iy - 1)) edge(a, a + 1, x0, z0, x1, z0)
        if (!land(ix, iy + 1)) edge(a + width, a + width + 1, x0, z1, x1, z1)
        if (!land(ix - 1, iy)) edge(a, a + width, x0, z0, x0, z1)
        if (!land(ix + 1, iy)) edge(a + 1, a + width + 1, x1, z0, x1, z1)
      }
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
    const geometry = buildWaterGeometry(this.dataset)
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: this.waterTimeUniform,
        uShallow: { value: new THREE.Color(COLORS.waterShallow) },
        uDeep: { value: new THREE.Color(COLORS.waterDeep) },
        uSunDir: { value: new THREE.Vector3(-0.74, 0.58, 0.48).normalize() },
        uSky: { value: new THREE.Color(COLORS.sky) },
      },
      vertexShader: /* glsl */ `
        attribute float aSwamp;
        attribute float aDepth;
        attribute float aContamination;
        varying vec3 vWaterWorld;
        varying vec3 vWaterNormal;
        varying float vSwamp;
        varying float vWaterDepth;
        varying float vWaterContamination;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWaterWorld = world.xyz;
          vWaterNormal = normalize(mat3(modelMatrix) * normal);
          vSwamp = aSwamp;
          vWaterDepth = aDepth;
          vWaterContamination = aContamination;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uShallow;
        uniform vec3 uDeep;
        uniform vec3 uSunDir;
        uniform vec3 uSky;
        varying vec3 vWaterWorld;
        varying vec3 vWaterNormal;
        varying float vSwamp;
        varying float vWaterDepth;
        varying float vWaterContamination;
        float waterHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float waterNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), f.x),
            mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        void main() {
          vec3 N = normalize(vWaterNormal);
          vec2 p = vWaterWorld.xz;
          float t = uTime;
          float wx = sin(p.x * 1.1 + t * 0.8) * 0.032
            + sin(p.y * 2.3 - t * 0.6) * 0.018
            + (waterNoise(p * 2.7 + vec2(t * 0.25, -t * 0.18)) - 0.5) * 0.075;
          float wz = cos(p.y * 1.3 + t * 0.7) * 0.032
            + cos(p.x * 2.1 - t * 0.5) * 0.018
            + (waterNoise(p * 2.3 + vec2(-t * 0.2, t * 0.22)) - 0.5) * 0.075;
          N = normalize(N + vec3(wx, 0.0, wz));
          vec3 V = normalize(cameraPosition - vWaterWorld);
          vec3 L = normalize(uSunDir);
          float diffuse = max(dot(N, L), 0.0);
          float spec = pow(max(dot(reflect(-L, N), V), 0.0), 90.0);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          vec3 base = mix(uShallow, uDeep, smoothstep(0.06, 0.95, vWaterDepth));
          vec3 color = base * (0.55 + 0.55 * diffuse)
            + vec3(1.0, 0.94, 0.82) * spec * 1.7
            + uSky * fresnel * 0.22;
          float foam = (1.0 - smoothstep(0.0, 0.09, vWaterDepth))
            * (0.55 + 0.25 * waterNoise(p * 7.0 + t * 0.15));
          color = mix(color, vec3(0.82, 0.88, 0.85), clamp(foam, 0.0, 1.0) * 0.28);
          if (vSwamp > 0.0) {
            vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p + 0.27 * sin(3.0*p.yx + t*0.08);
            float duckweed = smoothstep(0.64, 0.87, waterNoise(q*1.3) + 0.26*waterNoise(q*10.0));
            vec3 bog = mix(vec3(0.022,0.065,0.056), vec3(0.16,0.21,0.043), duckweed);
            color = mix(color, bog * (0.57 + diffuse) + vec3(spec*0.38 + fresnel*0.08), vSwamp);
          }
          float toxicAmount = smoothstep(0.06, 0.38, vWaterContamination);
          vec3 toxicBase = mix(vec3(0.16, 0.38, 0.27), vec3(0.47, 0.72, 0.36),
            waterNoise(p * 1.8 + vec2(t * 0.05, 0.0)));
          color = mix(
            color,
            toxicBase * (0.62 + 0.48 * diffuse) + vec3(0.9, 1.0, 0.62) * spec * 0.9,
            toxicAmount * 0.84
          );
          float scum = smoothstep(0.54, 0.82, waterNoise(p * 5.3 + vec2(t * 0.05, -t * 0.04)))
            * toxicAmount;
          color = mix(color, vec3(0.58, 0.8, 0.43), scum * 0.42);
          color += vec3(0.12, 0.23, 0.09) * toxicAmount * (0.35 + 0.65 * scum);
          float alpha = mix(0.72, 0.9, smoothstep(0.0, 0.55, vWaterDepth));
          gl_FragColor = vec4(color, mix(alpha, 0.94, vSwamp));
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 1
    mesh.name = 'water'
    return mesh
  }

  private buildRiverMesh(): THREE.Group {
    const { terrainAtlas, contaminationAt } = this.dataset
    const bankPositions: number[] = []
    const bankIndices: number[] = []
    const waterPositions: number[] = []
    const waterIndices: number[] = []
    const flow: number[] = []
    const surface = (x: number, y: number) => this.surfaceAtMap(x, y)
    for (const river of terrainAtlas.rivers) {
      if (river.points.length < 2) continue
      const width = channelWidth(river.width)
      const profile = riverProfile(river.points)
      flow.push(...profile.flow)
      appendRibbon(
        this.half,
        bankPositions,
        bankIndices,
        profile.points,
        width + 0.23,
        0.045,
        surface,
        false,
        0,
        undefined,
        true,
        undefined,
        profile.scales
      )
      appendRibbon(
        this.half,
        waterPositions,
        waterIndices,
        profile.points,
        width,
        0.115,
        surface,
        false,
        0,
        undefined,
        false,
        undefined,
        profile.scales
      )
    }
    const group = new THREE.Group()
    group.name = 'rivers'
    const bank = meshFromRibbons(bankPositions, bankIndices, 0x4d4d3a, 0.95)
    bank.receiveShadow = true
    group.add(bank)
    const clean = new THREE.Color(COLORS.river)
    const toxic = new THREE.Color(0x4e8a62)
    const peat = new THREE.Color(0x354f40)
    const riverColors = new Float32Array(waterPositions.length)
    for (let index = 0; index < waterPositions.length; index += 3) {
      const mapX = waterPositions[index] + this.half
      const mapY = waterPositions[index + 2] + this.half
      const toxicMix = smoothstep(0.08, 0.42, contaminationAt(mapX, mapY))
      const color = clean
        .clone()
        .lerp(toxic, toxicMix * 0.9)
        .lerp(peat, swampAt(this.dataset.swampCenter, mapX, mapY))
      riverColors[index] = color.r
      riverColors[index + 1] = color.g
      riverColors[index + 2] = color.b
    }
    const waterGeometry = new THREE.BufferGeometry()
    waterGeometry.setAttribute('position', new THREE.Float32BufferAttribute(waterPositions, 3))
    waterGeometry.setAttribute('color', new THREE.BufferAttribute(riverColors, 3))
    waterGeometry.setIndex(waterIndices)
    waterGeometry.computeVertexNormals()
    waterGeometry.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2))
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.04,
      side: THREE.DoubleSide,
    })
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.waterTimeUniform
      shader.vertexShader =
        'attribute vec2 aFlow; varying vec2 vFlow;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvFlow = aFlow;'
        )
      shader.fragmentShader =
        'uniform float uTime; varying vec2 vFlow;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        float bank = abs(vFlow.x);
        float downstream = vFlow.y - uTime * 0.48;
        float wave = downstream * 8.0 + 3.0 * bank * bank + sin(vFlow.y*3.0 + vFlow.x*7.0);
        float detail = 1.0 - smoothstep(0.035, 0.16, fwidth(vFlow.y));
        float streak = smoothstep(0.83,1.0,sin(wave)) * smoothstep(0.12,0.94,cos(vFlow.x*16.0+downstream*4.0));
        float foam = smoothstep(0.74,1.0,bank) * (0.6 + 0.4*sin(wave*1.7));
        diffuseColor.rgb *= 0.71 + 0.59 * bank;
        diffuseColor.rgb += vec3(0.48,0.69,0.65) * (streak*0.32 + foam*0.6) * detail;`
        )
    }
    const water = new THREE.Mesh(waterGeometry, material)
    water.receiveShadow = true
    group.add(water)
    return group
  }

  private isCrossingAt(x: number, y: number, margin = 0): boolean {
    const { terrainAtlas, waterBytes } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
    if (waterBytes[iy * width + ix] > 0) return true
    for (const segment of this.riverSegments) {
      const dx = segment.bx - segment.ax
      const dy = segment.by - segment.ay
      const lengthSquared = dx * dx + dy * dy
      if (lengthSquared <= 0) continue
      const t = clamp(((x - segment.ax) * dx + (y - segment.ay) * dy) / lengthSquared, 0, 1)
      const px = segment.ax + dx * t
      const py = segment.ay + dy * t
      const r = segment.half + margin
      if ((x - px) * (x - px) + (y - py) * (y - py) <= r * r) return true
    }
    return false
  }

  private bridgeHeights(points: readonly [number, number][]): number[] {
    const count = points.length
    const startSurface = this.surfaceAtMap(points[0][0], points[0][1])
    const endSurface = this.surfaceAtMap(points[count - 1][0], points[count - 1][1])
    return points.map(([x, y], index) => {
      const t = count > 1 ? index / (count - 1) : 0
      const bank = startSurface + (endSurface - startSurface) * t
      const arch = bank + 0.18 + Math.sin(Math.PI * t) * 0.16
      const clearance = this.surfaceAtMap(x, y) + 0.2
      return Math.max(arch, clearance)
    })
  }

  private routePieces(dense: [number, number][], route: TerrainRoute): RoutePiece[] {
    const { terrainAtlas, elevationBytes } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const bridgeFlags = dense.map(([x, y]) => this.isCrossingAt(x, y))
    const tunnelFlags = dense.map(([x, y], index) => {
      if (bridgeFlags[index]) return false
      const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
      return elevationBytes[iy * width + ix] / 255 >= this.dataset.tunnelLevel
    })
    const markSpans = (spans: readonly [number, number][][], flags: boolean[]) => {
      for (const span of spans) {
        if (span.length < 2) continue
        let first = Infinity
        let last = -1
        for (const [sx, sy] of span) {
          let bestIndex = -1
          let bestDistance = Infinity
          for (let index = 0; index < dense.length; index++) {
            const dx = dense[index][0] - sx
            const dy = dense[index][1] - sy
            const distance = dx * dx + dy * dy
            if (distance < bestDistance) {
              bestDistance = distance
              bestIndex = index
            }
          }
          if (bestDistance <= 2.25) {
            first = Math.min(first, bestIndex)
            last = Math.max(last, bestIndex)
          }
        }
        if (last >= 0 && first < last) {
          for (let index = first; index <= last; index++) flags[index] = true
        }
      }
    }
    if (route.bridges) markSpans(route.bridges, bridgeFlags)
    if (route.tunnels) markSpans(route.tunnels, tunnelFlags)
    for (let index = 0; index < dense.length; index++) {
      if (tunnelFlags[index]) bridgeFlags[index] = false
    }
    interface SpanRange {
      kind: 'bridge' | 'tunnel'
      start: number
      end: number
    }
    const spans: SpanRange[] = []
    const collect = (flags: boolean[], kind: 'bridge' | 'tunnel') => {
      let index = 0
      while (index < dense.length) {
        if (!flags[index]) {
          index++
          continue
        }
        let last = index
        while (last + 1 < dense.length && flags[last + 1]) last++
        spans.push({
          kind,
          start: Math.max(0, index - 1),
          end: Math.min(dense.length - 1, last + 1),
        })
        index = last + 1
      }
    }
    collect(bridgeFlags, 'bridge')
    collect(tunnelFlags, 'tunnel')
    spans.sort((a, b) => a.start - b.start || (a.kind === 'bridge' ? -1 : 1))
    const merged: SpanRange[] = []
    for (const span of spans) {
      let start = span.start
      const end = span.end
      const previous = merged[merged.length - 1]
      if (previous) {
        if (start <= previous.end) {
          if (span.kind === previous.kind) {
            previous.end = Math.max(previous.end, end)
            continue
          }
          start = previous.end + 1
          if (start > end) continue
        } else if (span.kind === previous.kind && start <= previous.end + 1) {
          previous.end = Math.max(previous.end, end)
          continue
        }
      }
      merged.push({ kind: span.kind, start, end })
    }
    const pieces: RoutePiece[] = []
    let cursor = 0
    for (const span of merged) {
      if (span.start > cursor) {
        const land = dense.slice(cursor, span.start + 1)
        if (land.length >= 2) pieces.push({ kind: 'land', points: land })
      }
      const slice = dense.slice(span.start, span.end + 1)
      if (slice.length >= 2) {
        if (span.kind === 'bridge') {
          pieces.push({ kind: 'bridge', points: slice, heights: this.bridgeHeights(slice) })
        } else {
          pieces.push({ kind: 'tunnel', points: slice })
        }
      }
      cursor = span.end
    }
    if (cursor < dense.length - 1) {
      const land = dense.slice(cursor)
      if (land.length >= 2) pieces.push({ kind: 'land', points: land })
    }
    return pieces
  }

  private collectTunnelPortals(points: readonly [number, number][], portals: TunnelPortal[]): void {
    if (points.length < 2) return
    const first = points[0]
    const second = points[1]
    const last = points[points.length - 1]
    const previous = points[points.length - 2]
    portals.push(
      { x: first[0], y: first[1], dx: first[0] - second[0], dy: first[1] - second[1] },
      { x: last[0], y: last[1], dx: last[0] - previous[0], dy: last[1] - previous[1] }
    )
  }

  private addTunnelPortals(
    group: THREE.Group,
    portals: readonly TunnelPortal[],
    portalScale = 1
  ): void {
    if (portals.length === 0) return
    const frame = new THREE.InstancedMesh(
      buildPortalFrameGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02 }),
      portals.length
    )
    const opening = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1.28, 1.12).translate(0, 0.55, -0.18),
      new THREE.MeshBasicMaterial({ color: 0x050706, side: THREE.DoubleSide }),
      portals.length
    )
    const position = new THREE.Vector3()
    const rotation = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0)
    portals.forEach((portal, index) => {
      const [worldX, worldZ] = this.mapToWorld(portal.x, portal.y)
      position.set(worldX, this.surfaceAtMap(portal.x, portal.y) - 0.06, worldZ)
      rotation.setFromAxisAngle(up, Math.atan2(portal.dx, portal.dy))
      scale.setScalar(portalScale)
      frame.setMatrixAt(index, new THREE.Matrix4().compose(position, rotation, scale))
      opening.setMatrixAt(index, new THREE.Matrix4().compose(position, rotation, scale))
    })
    frame.instanceMatrix.needsUpdate = true
    opening.instanceMatrix.needsUpdate = true
    frame.castShadow = true
    frame.receiveShadow = true
    group.add(frame)
    group.add(opening)
  }

  private addPierTransforms(
    points: readonly [number, number][],
    heights: readonly number[],
    target: THREE.Matrix4[],
    spacing = 1.45
  ): void {
    let travelled = spacing
    for (let index = 0; index < points.length; index++) {
      if (index > 0) {
        travelled += Math.hypot(
          points[index][0] - points[index - 1][0],
          points[index][1] - points[index - 1][1]
        )
      }
      const endpoint = index === 0 || index === points.length - 1
      if (!endpoint && travelled < spacing) continue
      if (!endpoint) travelled = 0
      const [x, y] = points[index]
      const deckBottom = heights[index] - 0.07
      const ground = this.heightAtMap(x, y) - 0.04
      const height = deckBottom - ground
      if (height < 0.05) continue
      const previous = points[Math.max(0, index - 1)]
      const next = points[Math.min(points.length - 1, index + 1)]
      const tx = next[0] - previous[0]
      const ty = next[1] - previous[1]
      const [worldX, worldZ] = this.mapToWorld(x, y)
      const position = new THREE.Vector3(worldX, ground + height / 2, worldZ)
      const rotation = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.atan2(tx, ty)
      )
      const scale = new THREE.Vector3(1, height, 1)
      target.push(new THREE.Matrix4().compose(position, rotation, scale))
    }
  }

  private addAbutmentTransforms(
    points: readonly [number, number][],
    heights: readonly number[],
    target: THREE.Matrix4[],
    width: number,
    depth: number
  ): void {
    if (points.length < 2) return
    const indices = [0, points.length - 1]
    for (const index of indices) {
      const [x, y] = points[index]
      const deckBottom = heights[index] - 0.08
      const ground = this.heightAtMap(x, y) - 0.06
      const height = deckBottom - ground
      if (height < 0.04) continue
      const previous = points[Math.max(0, index - 1)]
      const next = points[Math.min(points.length - 1, index + 1)]
      const [worldX, worldZ] = this.mapToWorld(x, y)
      const position = new THREE.Vector3(worldX, ground + height / 2, worldZ)
      const rotation = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.atan2(next[0] - previous[0], next[1] - previous[1])
      )
      target.push(
        new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(width, height, depth))
      )
    }
  }

  private addSleeperTransforms(
    points: readonly [number, number][],
    heights: readonly number[] | null,
    target: THREE.Matrix4[],
    spacing = 0.48,
    yOffset = 0.135
  ): void {
    const up = new THREE.Vector3(0, 1, 0)
    let travelled = spacing
    for (let index = 1; index < points.length; index++) {
      travelled += Math.hypot(
        points[index][0] - points[index - 1][0],
        points[index][1] - points[index - 1][1]
      )
      if (travelled < spacing) continue
      travelled = 0
      const [x, y] = points[index]
      const [worldX, worldZ] = this.mapToWorld(x, y)
      const prev = points[Math.max(0, index - 1)]
      const next = points[Math.min(points.length - 1, index + 1)]
      const yaw = Math.atan2(next[0] - prev[0], next[1] - prev[1])
      const surface = heights ? heights[index] : this.surfaceAtMap(x, y)
      const position = new THREE.Vector3(worldX, surface + yOffset, worldZ)
      const rotation = new THREE.Quaternion().setFromAxisAngle(up, yaw)
      target.push(new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(1, 1, 1)))
    }
  }

  private buildRoadsGroup(tracks: Map<string, THREE.Vector3[]>): THREE.Group {
    const { terrainAtlas, elevationBytes, waterBytes } = this.dataset
    const group = new THREE.Group()
    group.name = 'roads'
    interface RoadBuffers {
      casingPositions: number[]
      casingIndices: number[]
      topPositions: number[]
      topIndices: number[]
      centerPositions: number[]
      centerIndices: number[]
      bridgeCasingPositions: number[]
      bridgeCasingIndices: number[]
      bridgeDeckPositions: number[]
      bridgeDeckIndices: number[]
      bridgeRailPositions: number[]
      bridgeRailIndices: number[]
      pierTransforms: THREE.Matrix4[]
      abutmentTransforms: THREE.Matrix4[]
      portals: TunnelPortal[]
    }
    const buffersByClass = new Map<string, RoadBuffers>()
    const buffersFor = (roadClass: string): RoadBuffers => {
      let buffers = buffersByClass.get(roadClass)
      if (!buffers) {
        buffers = {
          casingPositions: [],
          casingIndices: [],
          topPositions: [],
          topIndices: [],
          centerPositions: [],
          centerIndices: [],
          bridgeCasingPositions: [],
          bridgeCasingIndices: [],
          bridgeDeckPositions: [],
          bridgeDeckIndices: [],
          bridgeRailPositions: [],
          bridgeRailIndices: [],
          pierTransforms: [],
          abutmentTransforms: [],
          portals: [],
        }
        buffersByClass.set(roadClass, buffers)
      }
      return buffers
    }
    const classGroups = new Map<string, THREE.Group>()
    const getClassGroup = (roadClass: string): THREE.Group => {
      let classGroup = classGroups.get(roadClass)
      if (!classGroup) {
        classGroup = new THREE.Group()
        classGroup.name = `road-class-${roadClass}`
        group.add(classGroup)
        classGroups.set(roadClass, classGroup)
      }
      return classGroup
    }
    const surface = (x: number, y: number) => this.surfaceAtMap(x, y)
    for (const road of terrainAtlas.roads) {
      const styleKey = routeRoadClass(road)
      const style = ROAD_CLASS_STYLES[styleKey] ?? ROAD_CLASS_STYLES.local
      const buffers = buffersFor(styleKey)
      const trail = styleKey === 'trail'
      const track: THREE.Vector3[] = []
      if (styleKey === 'highway' || styleKey === 'regional') tracks.set(road.id, track)
      const dense = densify(road.points, 0.28)
      for (const piece of this.routePieces(dense, road)) {
        if (piece.kind === 'tunnel') {
          if (!trail) this.collectTunnelPortals(piece.points, buffers.portals)
          continue
        }
        // Reuse deck elevations, including abutments, so walkers cross above the water.
        if (tracks.has(road.id)) {
          for (const [i, [x, y]] of piece.points.entries()) {
            const last = track[track.length - 1]
            if (last && last.x === x - this.half && last.z === y - this.half) {
              if (piece.heights) last.y = piece.heights[i] + 0.025
              continue
            }
            track.push(
              new THREE.Vector3(
                x - this.half,
                piece.heights ? piece.heights[i] + 0.025 : surface(x, y) + style.topLift,
                y - this.half
              )
            )
          }
        }
        if (piece.kind === 'land') {
          const profile =
            styleKey === 'local'
              ? countryRoadProfile(piece.points, (x, y) =>
                  this.isCrossingAt(x, y, roadFootprintClearance(road))
                )
              : undefined
          appendRibbon(
            this.half,
            buffers.casingPositions,
            buffers.casingIndices,
            profile?.points ?? piece.points,
            style.casingWidth,
            style.casingLift,
            surface,
            false,
            0,
            undefined,
            true,
            style.casingWidth,
            profile?.scales
          )
          appendRibbon(
            this.half,
            buffers.topPositions,
            buffers.topIndices,
            profile?.points ?? piece.points,
            style.topWidth,
            style.topLift,
            surface,
            false,
            0,
            undefined,
            true,
            style.casingWidth,
            profile?.scales
          )
          if (style.centerWidth && style.centerColor !== undefined) {
            appendRibbon(
              this.half,
              buffers.centerPositions,
              buffers.centerIndices,
              piece.points,
              style.centerWidth,
              style.centerLift ?? style.topLift + 0.02,
              surface,
              false,
              0,
              undefined,
              true,
              style.casingWidth
            )
          }
          continue
        }
        const heights = piece.heights ?? this.bridgeHeights(piece.points)
        const bridgeCasingWidth = style.casingWidth + 0.2
        const bridgeDeckWidth = style.casingWidth + 0.08
        appendRibbon(
          this.half,
          buffers.bridgeCasingPositions,
          buffers.bridgeCasingIndices,
          piece.points,
          bridgeCasingWidth,
          -0.07,
          surface,
          false,
          0,
          heights
        )
        appendRibbon(
          this.half,
          buffers.bridgeDeckPositions,
          buffers.bridgeDeckIndices,
          piece.points,
          bridgeDeckWidth,
          0,
          surface,
          false,
          0,
          heights
        )
        appendRibbon(
          this.half,
          buffers.topPositions,
          buffers.topIndices,
          piece.points,
          style.topWidth + 0.04,
          0.025,
          surface,
          false,
          0,
          heights
        )
        if (style.centerWidth && style.centerColor !== undefined) {
          appendRibbon(
            this.half,
            buffers.centerPositions,
            buffers.centerIndices,
            piece.points,
            style.centerWidth,
            0.045,
            surface,
            false,
            0,
            heights
          )
        }
        const railOffset = style.casingWidth / 2 + 0.02
        for (const offset of [-railOffset, railOffset]) {
          appendRibbon(
            this.half,
            buffers.bridgeRailPositions,
            buffers.bridgeRailIndices,
            piece.points,
            0.11,
            0.16,
            surface,
            false,
            offset,
            heights
          )
        }
        this.addPierTransforms(piece.points, heights, buffers.pierTransforms)
        this.addAbutmentTransforms(
          piece.points,
          heights,
          buffers.abutmentTransforms,
          bridgeCasingWidth + 0.12,
          0.58
        )
      }
    }
    for (const roadClass of ['trail', 'local', 'regional', 'highway']) {
      const buffers = buffersByClass.get(roadClass)
      const style = ROAD_CLASS_STYLES[roadClass]
      if (!buffers || !style) continue
      const hasLand = buffers.topPositions.length > 0
      const hasBridge = buffers.bridgeDeckPositions.length > 0
      if (!hasLand && !hasBridge && buffers.portals.length === 0) continue
      const classGroup = getClassGroup(roadClass)
      if (hasLand) {
        classGroup.add(
          meshFromRibbons(buffers.casingPositions, buffers.casingIndices, style.casingColor, 0.96)
        )
        classGroup.add(
          meshFromRibbons(buffers.topPositions, buffers.topIndices, style.topColor, 0.9)
        )
        if (buffers.centerPositions.length > 0 && style.centerColor !== undefined) {
          const centerline = meshFromRibbons(
            buffers.centerPositions,
            buffers.centerIndices,
            style.centerColor,
            0.85,
            0.66
          )
          centerline.renderOrder = 1
          classGroup.add(centerline)
        }
      }
      if (hasBridge) {
        classGroup.add(
          meshFromRibbons(
            buffers.bridgeCasingPositions,
            buffers.bridgeCasingIndices,
            0x5c5345,
            0.95
          )
        )
        classGroup.add(
          meshFromRibbons(buffers.bridgeDeckPositions, buffers.bridgeDeckIndices, 0xb7a889, 0.9)
        )
        classGroup.add(
          meshFromRibbons(buffers.bridgeRailPositions, buffers.bridgeRailIndices, 0x8d8271, 0.92)
        )
      }
      if (buffers.pierTransforms.length > 0) {
        const piers = new THREE.InstancedMesh(
          new THREE.BoxGeometry(0.28, 1, 0.36),
          new THREE.MeshStandardMaterial({ color: 0x6c6457, roughness: 0.96 }),
          buffers.pierTransforms.length
        )
        buffers.pierTransforms.forEach((matrix, index) => piers.setMatrixAt(index, matrix))
        piers.instanceMatrix.needsUpdate = true
        piers.castShadow = true
        piers.receiveShadow = true
        classGroup.add(piers)
      }
      if (buffers.abutmentTransforms.length > 0) {
        const abutments = new THREE.InstancedMesh(
          new THREE.BoxGeometry(1, 1, 1),
          new THREE.MeshStandardMaterial({ color: 0x7b7264, roughness: 0.96 }),
          buffers.abutmentTransforms.length
        )
        buffers.abutmentTransforms.forEach((matrix, index) => abutments.setMatrixAt(index, matrix))
        abutments.instanceMatrix.needsUpdate = true
        abutments.castShadow = true
        abutments.receiveShadow = true
        classGroup.add(abutments)
      }
      this.addTunnelPortals(classGroup, buffers.portals, 1.18)
    }
    const junctionClasses = new Map<string, string>()
    for (const road of terrainAtlas.roads) {
      const roadClass = routeRoadClass(road)
      for (const node of [road.from, road.to]) {
        if (!node.startsWith('junction-')) continue
        const existing = junctionClasses.get(node)
        if (
          !existing ||
          (ROAD_CLASS_PRIORITY[roadClass] ?? 0) > (ROAD_CLASS_PRIORITY[existing] ?? 0)
        ) {
          junctionClasses.set(node, roadClass)
        }
      }
    }
    const junctionById = new Map(terrainAtlas.junctions.map((junction) => [junction.id, junction]))
    const junctionBuffers = new Map<string, { positions: number[]; indices: number[] }>()
    const gridWidth = terrainAtlas.width
    const gridHeight = terrainAtlas.height
    for (const [junctionId, roadClass] of junctionClasses) {
      const junction = junctionById.get(junctionId)
      const style = ROAD_CLASS_STYLES[roadClass]
      if (!junction || !style) continue
      const ix = clamp(Math.floor((junction.x / this.size) * gridWidth), 0, gridWidth - 1)
      const iy = clamp(Math.floor((junction.y / this.size) * gridHeight), 0, gridHeight - 1)
      const cell = iy * gridWidth + ix
      if (waterBytes[cell] > 0 || elevationBytes[cell] / 255 >= this.dataset.tunnelLevel) {
        continue
      }
      let buffers = junctionBuffers.get(roadClass)
      if (!buffers) {
        buffers = { positions: [], indices: [] }
        junctionBuffers.set(roadClass, buffers)
      }
      const radius = style.casingWidth * 0.5 * (roadClass === 'local' ? COUNTRY_ROAD_SCALE : 1)
      const lift = 0.145
      const base = buffers.positions.length / 3
      const [worldX, worldZ] = this.mapToWorld(junction.x, junction.y)
      buffers.positions.push(worldX, this.surfaceAtMap(junction.x, junction.y) + lift, worldZ)
      const segments = 10
      for (let step = 0; step < segments; step++) {
        const angle = (step / segments) * Math.PI * 2
        const px = clamp(junction.x + Math.cos(angle) * radius, 0, this.size)
        const py = clamp(junction.y + Math.sin(angle) * radius, 0, this.size)
        const [pxWorld, pyWorld] = this.mapToWorld(px, py)
        buffers.positions.push(pxWorld, this.surfaceAtMap(px, py) + lift, pyWorld)
      }
      for (let step = 0; step < segments; step++) {
        const a = base + 1 + step
        const b = base + 1 + ((step + 1) % segments)
        buffers.indices.push(base, a, b)
      }
    }
    for (const [roadClass, buffers] of junctionBuffers) {
      const style = ROAD_CLASS_STYLES[roadClass]
      if (!style || buffers.positions.length === 0) continue
      getClassGroup(roadClass).add(
        meshFromRibbons(buffers.positions, buffers.indices, style.topColor, 0.9)
      )
    }
    for (const [roadClass, classGroup] of classGroups) {
      this.roadClassGroups.set(roadClass, classGroup)
    }
    return group
  }

  private buildRailsGroup(): THREE.Group {
    const { terrainAtlas } = this.dataset
    const group = new THREE.Group()
    group.name = 'rails'
    const bedPositions: number[] = []
    const bedIndices: number[] = []
    const railPositions: number[] = []
    const railIndices: number[] = []
    const bridgeCasingPositions: number[] = []
    const bridgeCasingIndices: number[] = []
    const bridgeDeckPositions: number[] = []
    const bridgeDeckIndices: number[] = []
    const bridgeParapetPositions: number[] = []
    const bridgeParapetIndices: number[] = []
    const bridgeBedPositions: number[] = []
    const bridgeBedIndices: number[] = []
    const bridgeRailPositions: number[] = []
    const bridgeRailIndices: number[] = []
    const sleeperTransforms: THREE.Matrix4[] = []
    const pierTransforms: THREE.Matrix4[] = []
    const abutmentTransforms: THREE.Matrix4[] = []
    const portals: TunnelPortal[] = []
    const surface = (x: number, y: number) => this.surfaceAtMap(x, y)
    for (const rail of terrainAtlas.rails) {
      const dense = densify(rail.points, 0.28)
      for (const piece of this.routePieces(dense, rail)) {
        if (piece.kind === 'tunnel') {
          this.collectTunnelPortals(piece.points, portals)
          continue
        }
        if (piece.kind === 'land') {
          appendRibbon(
            this.half,
            bedPositions,
            bedIndices,
            piece.points,
            0.82,
            0.06,
            surface,
            false,
            0,
            undefined,
            true,
            0.82
          )
          for (const offset of [-0.22, 0.22]) {
            appendRibbon(
              this.half,
              railPositions,
              railIndices,
              piece.points,
              0.1,
              0.155,
              surface,
              false,
              offset,
              undefined,
              true,
              0.82
            )
          }
          this.addSleeperTransforms(piece.points, null, sleeperTransforms, 0.48, 0.105)
          continue
        }
        const heights = piece.heights ?? this.bridgeHeights(piece.points)
        appendRibbon(
          this.half,
          bridgeCasingPositions,
          bridgeCasingIndices,
          piece.points,
          1.02,
          -0.07,
          surface,
          false,
          0,
          heights
        )
        appendRibbon(
          this.half,
          bridgeDeckPositions,
          bridgeDeckIndices,
          piece.points,
          0.9,
          0,
          surface,
          false,
          0,
          heights
        )
        for (const offset of [-0.48, 0.48]) {
          appendRibbon(
            this.half,
            bridgeParapetPositions,
            bridgeParapetIndices,
            piece.points,
            0.11,
            0.15,
            surface,
            false,
            offset,
            heights
          )
        }
        appendRibbon(
          this.half,
          bridgeBedPositions,
          bridgeBedIndices,
          piece.points,
          0.54,
          0.02,
          surface,
          false,
          0,
          heights
        )
        for (const offset of [-0.22, 0.22]) {
          appendRibbon(
            this.half,
            bridgeRailPositions,
            bridgeRailIndices,
            piece.points,
            0.1,
            0.07,
            surface,
            false,
            offset,
            heights
          )
        }
        this.addSleeperTransforms(piece.points, heights, sleeperTransforms, 0.48, 0.045)
        this.addPierTransforms(piece.points, heights, pierTransforms)
        this.addAbutmentTransforms(piece.points, heights, abutmentTransforms, 1.12, 0.54)
      }
    }
    this.addTunnelPortals(group, portals, 1.06)
    group.add(meshFromRibbons(bedPositions, bedIndices, COLORS.railBed, 0.98))
    group.add(meshFromRibbons(railPositions, railIndices, COLORS.railSteel, 0.35, 0.85))
    if (bridgeDeckPositions.length > 0) {
      group.add(meshFromRibbons(bridgeCasingPositions, bridgeCasingIndices, 0x5c5345, 0.95))
      group.add(meshFromRibbons(bridgeDeckPositions, bridgeDeckIndices, 0xb1a286, 0.9))
      group.add(meshFromRibbons(bridgeParapetPositions, bridgeParapetIndices, 0x897e6e, 0.92))
      group.add(meshFromRibbons(bridgeBedPositions, bridgeBedIndices, COLORS.railBed, 0.98))
      group.add(
        meshFromRibbons(bridgeRailPositions, bridgeRailIndices, COLORS.railSteel, 0.35, 0.85)
      )
    }
    if (sleeperTransforms.length > 0) {
      const sleepers = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.68, 0.05, 0.12),
        new THREE.MeshStandardMaterial({ color: 0x5a4734, roughness: 1 }),
        sleeperTransforms.length
      )
      sleeperTransforms.forEach((matrix, index) => sleepers.setMatrixAt(index, matrix))
      sleepers.instanceMatrix.needsUpdate = true
      sleepers.receiveShadow = true
      group.add(sleepers)
    }
    if (pierTransforms.length > 0) {
      const piers = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.27, 1, 0.36),
        new THREE.MeshStandardMaterial({ color: 0x6c6457, roughness: 0.96 }),
        pierTransforms.length
      )
      pierTransforms.forEach((matrix, index) => piers.setMatrixAt(index, matrix))
      piers.instanceMatrix.needsUpdate = true
      piers.castShadow = true
      piers.receiveShadow = true
      group.add(piers)
    }
    if (abutmentTransforms.length > 0) {
      const abutments = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: 0x776e60, roughness: 0.96 }),
        abutmentTransforms.length
      )
      abutmentTransforms.forEach((matrix, index) => abutments.setMatrixAt(index, matrix))
      abutments.instanceMatrix.needsUpdate = true
      abutments.castShadow = true
      abutments.receiveShadow = true
      group.add(abutments)
    }
    return group
  }

  private buildRegionLines(): THREE.Group {
    const { terrainAtlas } = this.dataset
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
          this.half,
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
    this.regionLineMaterial = material
    const mesh = new THREE.Mesh(geometry, material)
    mesh.renderOrder = 8
    group.add(mesh)
    return group
  }

  private buildFogMesh(): { mesh: THREE.Mesh; uniforms: { uReveal: { value: THREE.Texture } } } {
    const { terrainAtlas, elevationBytes, waterBytes } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const positions = new Float32Array(width * height * 3)
    const uvs = new Float32Array(width * height * 2)
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        const x = (ix / (width - 1) - 0.5) * this.size
        const z = (iy / (height - 1) - 0.5) * this.size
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
        if (!landQuad(this.dataset.voidBytes, width, ix, iy)) continue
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
    geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, cursor), 1))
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

  private cellSlope(ix: number, iy: number, width: number, height: number): number {
    const { elevationBytes } = this.dataset
    const left = elevationBytes[iy * width + Math.max(0, ix - 1)] / 255
    const right = elevationBytes[iy * width + Math.min(width - 1, ix + 1)] / 255
    const up = elevationBytes[Math.max(0, iy - 1) * width + ix] / 255
    const down = elevationBytes[Math.min(height - 1, iy + 1) * width + ix] / 255
    return Math.hypot(
      ((right - left) * width) / (2 * this.size),
      ((down - up) * height) / (2 * this.size)
    )
  }

  private buildVaultSpurs(): void {
    for (const hatch of this.detailSpecs.flatMap((spec) =>
      spec.kind === 'vaultHatch' || spec.kind === 'vaultdoor' ? spec.items : []
    )) {
      if (!hatch.accessSpur) continue
      const positions: number[] = []
      const indices: number[] = []
      appendRibbon(
        this.half,
        positions,
        indices,
        hatch.accessSpur,
        0.26,
        0.055,
        (x, y) => this.surfaceAtMap(x, y),
        false,
        0,
        undefined,
        true
      )
      const spur = meshFromRibbons(positions, indices, 0xaa906a)
      this.vaultSpurs.set(hatch, spur)
      this.vaultSpurGroup.add(spur)
    }
  }

  private hatchAccessSpur(hatch: DetailItem, route: TerrainRoute): [number, number][] | undefined {
    const trail = densify(route.points, 0.28)
    const distance = ([x, y]: [number, number]) => Math.hypot(x - hatch.x, y - hatch.y)
    // Allow a narrow verge between the pad and the existing trail shoulder.
    const reach = hatch.scale + roadFootprintClearance(route) + 0.1
    if (trail.some((point) => distance(point) <= reach)) return undefined

    // Unit normal to the approach trail, used for a single bend halfway
    // across the lateral displacement to the hatch.
    const nx = Math.cos(hatch.rotation)
    const ny = -Math.sin(hatch.rotation)
    // A mapped endpoint can be in water. Try nearby trail samples, turning
    // around the head of a channel if a straight approach would cross it.
    const target: [number, number] = [hatch.x, hatch.y]
    for (const start of trail
      .filter((p) => distance(p) < 6.5)
      .sort((a, b) => distance(a) - distance(b))) {
      const offset = ((hatch.x - start[0]) * nx + (hatch.y - start[1]) * ny) * 0.5
      const bend: [number, number] = [start[0] + nx * offset, start[1] + ny * offset]
      for (const points of [
        [start, target],
        [start, bend, target],
      ]) {
        const path = densify(points, 0.1)
        if (path.some(([x, y]) => this.isCrossingAt(x, y, RIVER_BANK_MARGIN))) continue
        // Tuck the last sample just inside the octagonal apron.
        const end = path.findIndex((point) => distance(point) <= 0.8 * hatch.scale)
        return path.slice(0, end + 1)
      }
    }
    return undefined
  }

  private buildDetailScatter(): void {
    const {
      terrainAtlas,
      waterBytes,
      elevationBytes,
      biomeBytes,
      hazardZones,
      contaminationAt,
      territories,
      siteLandmarks,
      swampCenter,
      themedAreas = [],
      voidBytes,
    } = this.dataset
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const count = width * height
    const rng = seededRandom(`${terrainAtlas.seed}:detail-v1`)
    const tau = Math.PI * 2
    const buckets = Object.fromEntries<DetailItem[]>(
      DETAIL_KINDS.map((kind) => [kind, new Array<DetailItem>()])
    )
    const roadMask = new Uint8Array(count)
    const placeMask = new Uint8Array(count)
    const markDisk = (mask: Uint8Array, x: number, y: number, mapRadius: number) => {
      const cx = clamp(Math.floor((x / this.size) * width), 0, width - 1)
      const cy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
      const cells = Math.max(1, Math.ceil((mapRadius / this.size) * width))
      for (let oy = -cells; oy <= cells; oy++) {
        const py = cy + oy
        if (py < 0 || py >= height) continue
        for (let ox = -cells; ox <= cells; ox++) {
          const px = cx + ox
          if (px < 0 || px >= width) continue
          if (ox * ox + oy * oy <= cells * cells + 1) mask[py * width + px] = 1
        }
      }
    }
    const markRoute = (route: TerrainRoute, clearance: number) => {
      for (const [x, y] of densify(route.points, 0.35)) markDisk(roadMask, x, y, clearance)
      for (const piece of this.routePieces(densify(route.points, 0.28), route)) {
        if (piece.kind === 'tunnel') {
          const first = piece.points[0]
          const last = piece.points[piece.points.length - 1]
          markDisk(roadMask, first[0], first[1], 2.1)
          markDisk(roadMask, last[0], last[1], 2.1)
        } else if (piece.kind === 'bridge') {
          const first = piece.points[0]
          const last = piece.points[piece.points.length - 1]
          markDisk(roadMask, first[0], first[1], 1.45)
          markDisk(roadMask, last[0], last[1], 1.45)
        }
      }
    }
    for (const road of terrainAtlas.roads) markRoute(road, 1.05)
    for (const rail of terrainAtlas.rails) markRoute(rail, 1.15)
    for (const place of terrainAtlas.places) markDisk(placeMask, place.x, place.y, 1.55)
    const terrainValid = (x: number, y: number, maxSlope: number, avoidRoads = true): boolean => {
      const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
      const index = iy * width + ix
      if (waterBytes[index] > 0 || voidBytes?.[index]) return false
      if (avoidRoads && roadMask[index]) return false
      return this.cellSlope(ix, iy, width, height) <= maxSlope
    }

    const biomes = terrainAtlas.biomes
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        if (waterBytes[index] > 0 || roadMask[index] || voidBytes?.[index]) continue
        const biome = biomes[biomeBytes[index]]
        if (!biome) continue
        const roll = rng()
        let kind: DetailKind | null = null
        if (biome === 'forest') {
          if (roll < 0.052) kind = 'tree'
          else if (roll < 0.06) kind = 'bush'
          else if (roll < 0.066) kind = 'deadTree'
        } else if (biome === 'marsh') {
          if (roll < 0.026) kind = 'bush'
          else if (roll < 0.029) kind = 'tree'
          else if (roll < 0.034) kind = 'deadTree'
        } else if (biome === 'grassland') {
          if (roll < 0.007) kind = 'tree'
          else if (roll < 0.019) kind = 'bush'
          else if (roll < 0.022) kind = 'deadTree'
        } else if (biome === 'scrub') {
          if (roll < 0.013) kind = 'bush'
          else if (roll < 0.023) kind = 'rock'
          else if (roll < 0.029) kind = 'deadTree'
        } else if (biome === 'badlands') {
          if (roll < 0.016) kind = 'rock'
          else if (roll < 0.02) kind = 'bush'
          else if (roll < 0.028) kind = 'deadTree'
        } else if (biome === 'rock') {
          if (roll < 0.042) kind = 'rock'
          else if (roll < 0.048) kind = 'deadTree'
        } else if (biome === 'alpine') {
          if (roll < 0.012) kind = 'rock'
          else if (roll < 0.016) kind = 'deadTree'
        } else if (biome === 'shore') {
          if (roll < 0.006) kind = 'bush'
          else if (roll < 0.009) kind = 'deadTree'
        }
        if (!kind) continue
        if (placeMask[index] && kind !== 'rock') continue
        const slope = this.cellSlope(ix, iy, width, height)
        if (slope > (kind === 'tree' || kind === 'deadTree' ? 0.18 : 0.24)) continue
        const jitterX = (rng() - 0.5) * 0.46
        const jitterY = (rng() - 0.5) * 0.46
        const x = ((ix + 0.5 + jitterX) / width) * this.size
        const y = ((iy + 0.5 + jitterY) / height) * this.size
        const baseScale =
          kind === 'tree'
            ? 0.75 + rng() * 0.65
            : kind === 'bush'
              ? 0.7 + rng() * 0.65
              : kind === 'rock'
                ? 0.65 + rng() * 0.9
                : kind === 'deadTree'
                  ? 0.72 + rng() * 0.62
                  : 0.8 + rng() * 0.3
        if (waterBytes[index] > 0) continue
        buckets[kind].push({ x, y, rotation: rng() * tau, scale: baseScale, shade: rng() })
      }
    }

    // Structures and story assets validate rotated, scaled footprints against
    // densified road/rail corridors plus bridge/portal clearance zones.
    const { corridors: transportCorridors, zones: clearanceZones } = buildRouteFootprintCorridors(
      terrainAtlas.roads,
      terrainAtlas.rails,
      (dense, route) => this.routePieces(dense, route)
    )
    const riverCorridors = buildRiverFootprintCorridors(terrainAtlas)
    const routeSegments = [...transportCorridors, ...riverCorridors]
    const footprintTerrainValid = (
      x: number,
      y: number,
      rotation: number,
      kind: DetailKind,
      scale: number,
      maxSlope: number
    ): boolean => {
      const footprint = DETAIL_FOOTPRINTS[kind]
      if (!footprint) return terrainValid(x, y, maxSlope, false)
      const halfWidth = footprint.halfWidth * scale
      const halfDepth = footprint.halfDepth * scale
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      const offsets: [number, number][] = [
        [0, 0],
        [halfWidth, halfDepth],
        [halfWidth, -halfDepth],
        [-halfWidth, halfDepth],
        [-halfWidth, -halfDepth],
      ]
      for (const [lx, lz] of offsets) {
        const px = x + lx * cos + lz * sin
        const py = y - lx * sin + lz * cos
        if (!terrainValid(px, py, maxSlope + 0.04, false)) return false
      }
      return true
    }

    for (const place of terrainAtlas.places) {
      const used: [number, number][] = []
      const tryPlace = (
        kind: DetailKind,
        minRadius: number,
        maxRadius: number,
        scaleMin: number,
        scaleMax: number,
        maxSlope = 0.24,
        minSeparation = 0.42
      ): boolean => {
        for (let attempt = 0; attempt < 40; attempt++) {
          const angle = rng() * tau
          const radius = minRadius + Math.sqrt(rng()) * (maxRadius - minRadius)
          const x = place.x + Math.cos(angle) * radius
          const y = place.y + Math.sin(angle) * radius
          if (x < 1 || x > this.size - 1 || y < 1 || y > this.size - 1) continue
          const rotation = rng() * tau
          const scale = scaleMin + rng() * (scaleMax - scaleMin)
          const shade = rng()
          if (!footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones)) {
            continue
          }
          if (!footprintTerrainValid(x, y, rotation, kind, scale, maxSlope)) continue
          if (used.some(([ux, uy]) => Math.hypot(x - ux, y - uy) < minSeparation)) continue
          used.push([x, y])
          buckets[kind].push({ x, y, rotation, scale, shade })
          return true
        }
        return false
      }
      const addRing = (
        kind: DetailKind,
        segments: number,
        radius: number,
        scaleMin: number,
        scaleMax: number
      ) => {
        const offset = rng() * tau
        for (let index = 0; index < segments; index++) {
          const angle = offset + (index / segments) * tau
          const x = place.x + Math.cos(angle) * radius
          const y = place.y + Math.sin(angle) * radius
          if (x < 1 || x > this.size - 1 || y < 1 || y > this.size - 1) continue
          const rotation = -angle - Math.PI / 2
          const scale = scaleMin + rng() * (scaleMax - scaleMin)
          const shade = rng()
          if (!footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones)) {
            continue
          }
          if (!footprintTerrainValid(x, y, rotation, kind, scale, 0.3)) continue
          if (used.some(([ux, uy]) => Math.hypot(x - ux, y - uy) < 0.3)) continue
          used.push([x, y])
          buckets[kind].push({ x, y, rotation, scale, shade })
        }
      }
      if (place.role === 'vault') {
        if (terrainValid(place.x, place.y, 0.4, false)) {
          const randomRotation = rng() * tau
          const scale = place.home ? 1.18 : 0.95 + rng() * 0.16
          const shade = rng()
          // Home and hostile vaults use the upright portal; quieter vaults use
          // a ground hatch entrance (e.g. Rivet Deep's service hatch and the
          // abandoned silo vault). Orient the hinge away from the approach
          // trail, and nudge the full rotated footprint clear of rivers/water
          // while keeping the intentional trail approach connection.
          const usesHatch = !place.home && place.family !== 'threat'
          let approach: TerrainRoute | undefined
          let approachRotation: number | null = null
          for (const route of terrainAtlas.roads) {
            if (route.points.length < 2) continue
            const adjacent =
              route.from === place.id
                ? route.points[1]
                : route.to === place.id
                  ? route.points[route.points.length - 2]
                  : null
            if (!adjacent) continue
            const awayX = place.x - adjacent[0]
            const awayY = place.y - adjacent[1]
            if (Math.hypot(awayX, awayY) < 0.05) continue
            approach = route
            approachRotation = Math.atan2(awayX, awayY)
            break
          }
          if (!usesHatch) {
            // Keep the routing node at the turnout. Face the entrance back
            // toward it, with just a short unpaved approach to the steps.
            const door: DetailItem = {
              x: place.x,
              y: place.y,
              rotation: randomRotation,
              scale,
              shade,
            }
            const facing = approachRotation === null ? 0 : approachRotation + Math.PI
            offsets: for (const radius of [1.65, 2.05, 2.5]) {
              for (let step = 0; step < 16; step++) {
                const rotation = facing + (Math.ceil(step / 2) * (step % 2 ? 1 : -1) * tau) / 16
                const x = place.x - Math.sin(rotation) * radius
                const y = place.y - Math.cos(rotation) * radius
                if (
                  !footprintClearOfRoutes(
                    x,
                    y,
                    rotation,
                    'vaultdoor',
                    scale,
                    routeSegments,
                    clearanceZones
                  )
                )
                  continue
                if (!footprintTerrainValid(x, y, rotation, 'vaultdoor', scale, 0.34)) continue
                if (
                  terrainAtlas.places.some(
                    (other) => other !== place && Math.hypot(x - other.x, y - other.y) < 2.5
                  )
                )
                  continue
                const end: [number, number] = [
                  x + Math.sin(rotation) * 0.5 * scale,
                  y + Math.cos(rotation) * 0.5 * scale,
                ]
                const path = densify([[place.x, place.y], end], 0.1)
                if (path.some(([px, py]) => this.isCrossingAt(px, py, RIVER_BANK_MARGIN))) continue
                Object.assign(door, { x, y, rotation, accessSpur: path })
                break offsets
              }
            }
            buckets.vaultdoor.push(door)
          } else {
            const hatchRotation = approachRotation ?? randomRotation
            const hatchSpotValid = (x: number, y: number): boolean => {
              if (x < 2 || x > this.size - 2 || y < 2 || y > this.size - 2) return false
              for (const other of terrainAtlas.places) {
                if (other.id === place.id) continue
                if (Math.hypot(x - other.x, y - other.y) < 2.8) return false
              }
              if (
                !footprintClearOfRoutes(x, y, hatchRotation, 'vaultHatch', scale, riverCorridors)
              ) {
                return false
              }
              return footprintTerrainValid(x, y, hatchRotation, 'vaultHatch', scale, 0.34)
            }
            let placedHatch = false
            if (hatchSpotValid(place.x, place.y)) {
              buckets.vaultHatch.push({
                x: place.x,
                y: place.y,
                rotation: hatchRotation,
                scale,
                shade,
              })
              placedHatch = true
            } else {
              // Prefer nudging away from the nearest river into the same land
              // pocket as the approach trail instead of hopping the channel.
              let nearestRiverVector: [number, number] | null = null
              let nearestRiverDistance = Infinity
              for (const segment of riverCorridors) {
                const dx = segment.bx - segment.ax
                const dy = segment.by - segment.ay
                const lengthSquared = dx * dx + dy * dy
                const t =
                  lengthSquared <= 0
                    ? 0
                    : clamp(
                        ((place.x - segment.ax) * dx + (place.y - segment.ay) * dy) / lengthSquared,
                        0,
                        1
                      )
                const qx = segment.ax + dx * t
                const qy = segment.ay + dy * t
                const distance = Math.hypot(place.x - qx, place.y - qy)
                if (distance < nearestRiverDistance) {
                  nearestRiverDistance = distance
                  nearestRiverVector = [place.x - qx, place.y - qy]
                }
              }
              const awayAngle = nearestRiverVector
                ? Math.atan2(nearestRiverVector[1], nearestRiverVector[0])
                : hatchRotation
              const offsetAngles = [0, 15, -15, 30, -30, 45, -45, 60, -60, 75, -75, 90, -90].map(
                (degrees) => awayAngle + (degrees * Math.PI) / 180
              )
              for (const radius of [1.1, 1.4, 1.7, 2.0, 2.3, 2.6, 2.9, 3.2]) {
                for (const angle of offsetAngles) {
                  if (placedHatch) break
                  const x = place.x + Math.cos(angle) * radius
                  const y = place.y + Math.sin(angle) * radius
                  if (!hatchSpotValid(x, y)) continue
                  const hatch: DetailItem = { x, y, rotation: hatchRotation, scale, shade }
                  if (approach) hatch.accessSpur = this.hatchAccessSpur(hatch, approach)
                  buckets.vaultHatch.push(hatch)
                  placedHatch = true
                }
                if (placedHatch) break
              }
            }
            if (!placedHatch) {
              buckets.vaultdoor.push({
                x: place.x,
                y: place.y,
                rotation: randomRotation,
                scale,
                shade,
              })
            }
          }
        }
      } else if (place.role === 'major-town') {
        for (let index = 0; index < 8; index++) {
          tryPlace('house', 0.35, 1.45, 0.8, 1.15, 0.2, 0.48)
        }
        for (let index = 0; index < 2; index++) {
          tryPlace('shack', 0.3, 1.2, 0.9, 1.2, 0.22, 0.44)
        }
        tryPlace('watertower', 0.5, 1.15, 0.9, 1.05, 0.16, 0.6)
        tryPlace('mast', 0.6, 1.3, 0.9, 1.05, 0.24, 0.5)
        tryPlace('warehouse', 0.5, 1.25, 0.85, 1.0, 0.16, 0.65)
        addRing('fence', 6, 1.55, 0.95, 1.05)
      } else if (place.role === 'minor-settlement') {
        for (let index = 0; index < 4; index++) {
          tryPlace('shack', 0.3, 1.15, 0.85, 1.15, 0.22, 0.42)
        }
        tryPlace('house', 0.35, 1.1, 0.8, 1.0, 0.2, 0.48)
        tryPlace('watertower', 0.5, 1.15, 0.7, 0.85, 0.18, 0.55)
        tryPlace('tank', 0.3, 1.1, 0.7, 0.9, 0.24, 0.42)
        addRing('fence', 4, 1.25, 0.85, 1.0)
      } else if (place.role === 'industry') {
        for (let index = 0; index < 2; index++) {
          tryPlace('warehouse', 0.4, 1.25, 0.9, 1.1, 0.18, 0.62)
        }
        for (let index = 0; index < 2; index++) {
          tryPlace('chimney', 0.4, 1.25, 0.85, 1.15, 0.2, 0.5)
        }
        for (let index = 0; index < 2; index++) {
          tryPlace('tank', 0.3, 1.15, 0.85, 1.1, 0.22, 0.45)
        }
        tryPlace('tower', 0.4, 1.15, 0.75, 0.9, 0.2, 0.5)
        tryPlace('wreck', 0.5, 1.35, 0.8, 1.0, 0.26, 0.4)
      } else if (place.role === 'signal') {
        tryPlace('mast', 0.85, 1.45, 1.0, 1.18, 0.28, 0.45)
        tryPlace('house', 0.55, 1.2, 0.7, 0.85, 0.22, 0.45)
        addRing('fence', 3, 1.05, 0.8, 0.95)
      } else if (place.role === 'ruin') {
        const landmark = siteLandmarks.get(place.id)
        if (landmark) {
          if (!tryPlace(landmark, 1.3, 2.7, 0.85, 1.1, 0.35))
            tryPlace(landmark, 1, 3.2, 0.6, 0.85, 0.35)
          continue
        }
        for (let index = 0; index < 3; index++) {
          tryPlace('ruin', 0.35, 1.35, 0.85, 1.25, 0.28, 0.5)
        }
        tryPlace('wreck', 0.4, 1.3, 0.8, 1.05, 0.25, 0.45)
      } else if (place.role === 'cache') {
        tryPlace('stash', 0.2, 0.45, 0.9, 1.1, 0.3, 0.35)
      }
    }

    const usedRoadside: [number, number][] = []
    const roadsideSpotFree = (x: number, y: number, maxSlope: number): boolean => {
      if (x < 1 || x > this.size - 1 || y < 1 || y > this.size - 1) return false
      if (!terrainValid(x, y, maxSlope, false)) return false
      const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
      if (placeMask[iy * width + ix]) return false
      return !usedRoadside.some(([ux, uy]) => Math.hypot(x - ux, y - uy) < 0.95)
    }
    const sampleRoadside = (
      routeFilter: (route: TerrainRoute) => boolean,
      kind: DetailKind,
      spacingMin: number,
      spacingMax: number,
      offset: number,
      maxSlope: number,
      scaleMin: number,
      scaleMax: number,
      rotationMode: 'panel' | 'along' | 'cross'
    ) => {
      let side = 1
      for (const route of terrainAtlas.roads) {
        if (route.kind !== 'road' || !routeFilter(route)) continue
        const points = route.points
        let travelled = 0
        let next = spacingMin + rng() * (spacingMax - spacingMin)
        for (let index = 1; index < points.length; index++) {
          const a = points[index - 1]
          const b = points[index]
          const dx = b[0] - a[0]
          const dy = b[1] - a[1]
          const length = Math.hypot(dx, dy)
          if (length <= 0) continue
          while (travelled + length >= next) {
            const t = (next - travelled) / length
            const px = a[0] + dx * t
            const py = a[1] + dy * t
            const nx = -dy / length
            const ny = dx / length
            side = -side
            const x = px + nx * offset * side
            const y = py + ny * offset * side
            if (roadsideSpotFree(x, y, maxSlope)) {
              usedRoadside.push([x, y])
              const rotation =
                rotationMode === 'panel'
                  ? Math.atan2(dx, dy)
                  : rotationMode === 'cross'
                    ? Math.atan2(-dx, -dy)
                    : -Math.atan2(dy, dx)
              buckets[kind].push({
                x,
                y,
                rotation,
                scale: scaleMin + rng() * (scaleMax - scaleMin),
                shade: rng(),
              })
            }
            next += spacingMin + rng() * (spacingMax - spacingMin)
          }
          travelled += length
        }
      }
    }
    const isHighway = (route: TerrainRoute) => route.roadClass === 'highway'
    const isHighwayOrRegional = (route: TerrainRoute) =>
      route.roadClass === 'highway' || route.roadClass === 'regional'
    sampleRoadside(isHighwayOrRegional, 'serviceStation', 58, 84, 1.45, 0.22, 0.88, 1.08, 'along')
    sampleRoadside(isHighwayOrRegional, 'highwaySign', 14, 22, 1.12, 0.3, 0.8, 1.05, 'panel')
    sampleRoadside(isHighway, 'pylon', 25, 38, 1.75, 0.32, 0.85, 1.05, 'along')
    for (const station of [...buckets.serviceStation]) {
      for (const angleOffset of [0.8, 2.3]) {
        const angle = rng() * tau
        const distance = 0.55 + rng() * 0.35
        const x = station.x + Math.cos(angle) * distance
        const y = station.y + Math.sin(angle) * distance
        if (!terrainValid(x, y, 0.3, false)) continue
        buckets.wreck.push({
          x,
          y,
          rotation: rng() * tau,
          scale: 0.65 + rng() * 0.25,
          shade: rng(),
        })
        if (angleOffset > 2) break
      }
    }
    for (const place of terrainAtlas.places) {
      if (place.role !== 'major-town') continue
      const route = terrainAtlas.roads.find(
        (entry) =>
          entry.kind === 'road' &&
          (entry.from === place.id || entry.to === place.id) &&
          isHighwayOrRegional(entry)
      )
      if (!route) continue
      const points = route.from === place.id ? route.points : [...route.points].reverse()
      let remaining = 2.3
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1]
        const b = points[index]
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const length = Math.hypot(dx, dy)
        if (length <= 0) continue
        if (remaining > length) {
          remaining -= length
          continue
        }
        const t = remaining / length
        const px = a[0] + dx * t
        const py = a[1] + dy * t
        const nx = -dy / length
        const ny = dx / length
        const x = px + nx * 1.1
        const y = py + ny * 1.1
        if (roadsideSpotFree(x, y, 0.28)) {
          usedRoadside.push([x, y])
          buckets.checkpoint.push({
            x,
            y,
            rotation: Math.atan2(-dx, -dy),
            scale: 0.88 + rng() * 0.16,
            shade: rng(),
          })
        }
        break
      }
    }

    // Burned-out vehicles along the road network.
    let nextWreck = 12 + rng() * 10
    let wreckDistance = 0
    let side = 1
    for (const route of terrainAtlas.roads) {
      if (route.kind === 'trail') continue
      for (let index = 1; index < route.points.length; index++) {
        const a = route.points[index - 1]
        const b = route.points[index]
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const segmentLength = Math.hypot(dx, dy)
        if (segmentLength <= 0) continue
        wreckDistance += segmentLength
        if (wreckDistance < nextWreck) continue
        wreckDistance = 0
        nextWreck = 15 + rng() * 12
        const t = 0.25 + rng() * 0.5
        const nx = -dy / segmentLength
        const ny = dx / segmentLength
        const offset = 0.5 + rng() * 0.35
        side = -side
        const x = a[0] + dx * t + nx * offset * side
        const y = a[1] + dy * t + ny * offset * side
        if (x < 1 || x > this.size - 1 || y < 1 || y > this.size - 1) continue
        if (!terrainValid(x, y, 0.3, false)) continue
        buckets.wreck.push({
          x,
          y,
          rotation: rng() * tau,
          scale: 0.72 + rng() * 0.35,
          shade: rng(),
        })
      }
    }

    // M9a pre-war atomic-age roadside story: diners, faded optimistic
    // billboards, bulbous car wrecks and ruined suburban blocks. Placed on a
    // separate seeded pass after the M7b scatter so existing details keep their
    // layout, and validated clear of roads, places and sightline footprints.
    const storySpots: { x: number; y: number; radius: number }[] = []
    const clearNaturalAround = (x: number, y: number, radius: number) => {
      const keep = (item: DetailItem) => Math.hypot(x - item.x, y - item.y) >= radius
      buckets.tree = buckets.tree.filter(keep)
      buckets.bush = buckets.bush.filter(keep)
      buckets.rock = buckets.rock.filter(keep)
      buckets.deadTree = buckets.deadTree.filter(keep)
      buckets.wreck = buckets.wreck.filter(keep)
    }
    const storySpotFree = (
      x: number,
      y: number,
      maxSlope: number,
      minPlaceDistance: number,
      footprintRadius: number
    ): boolean => {
      if (x < 2 || x > this.size - 2 || y < 2 || y > this.size - 2) return false
      if (!terrainValid(x, y, maxSlope, false)) return false
      if (footprintRadius >= 0.7) {
        const sample = footprintRadius * 0.62
        const offsets: [number, number][] = [
          [sample, 0],
          [-sample, 0],
          [0, sample],
          [0, -sample],
        ]
        for (const [ox, oy] of offsets) {
          if (!terrainValid(x + ox, y + oy, maxSlope + 0.04, false)) return false
        }
      }
      for (const place of terrainAtlas.places) {
        if (Math.hypot(x - place.x, y - place.y) < minPlaceDistance) return false
      }
      const usedClearance = footprintRadius >= 0.9 ? 1.2 : 0.55
      for (const [ux, uy] of usedRoadside) {
        if (Math.hypot(x - ux, y - uy) < footprintRadius + usedClearance) return false
      }
      return !storySpots.some(
        (spot) => Math.hypot(x - spot.x, y - spot.y) < footprintRadius + spot.radius
      )
    }
    const roadClassOrder: Record<string, number> = { highway: 0, regional: 1, local: 2 }
    const roadsFromPlace = (placeId: string) =>
      terrainAtlas.roads
        .filter(
          (route) => route.kind === 'road' && (route.from === placeId || route.to === placeId)
        )
        .sort(
          (left, right) =>
            (roadClassOrder[left.roadClass ?? 'local'] ?? 3) -
            (roadClassOrder[right.roadClass ?? 'local'] ?? 3)
        )
    const routePointFrom = (route: TerrainRoute, anchorId: string | null, distance: number) => {
      const points =
        anchorId !== null && route.to === anchorId ? [...route.points].reverse() : route.points
      let remaining = distance
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1]
        const b = points[index]
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const length = Math.hypot(dx, dy)
        if (length <= 0) continue
        if (remaining > length) {
          remaining -= length
          continue
        }
        const t = remaining / length
        return {
          x: a[0] + dx * t,
          y: a[1] + dy * t,
          dx,
          dy,
          nx: -dy / length,
          ny: dx / length,
        }
      }
      return null
    }
    const placeStoryAlongRoute = (
      kind: 'diner' | 'suburbBlock',
      route: TerrainRoute,
      anchorId: string,
      distances: readonly number[],
      offset: number,
      maxSlope: number,
      minPlaceDistance: number,
      footprint: number,
      scaleMin: number,
      scaleMax: number
    ): boolean => {
      let trySide = 1
      for (const distance of distances) {
        const base = routePointFrom(route, anchorId, distance)
        if (!base) continue
        for (const extraOffset of [0, 0.75, -0.35]) {
          for (let attempt = 0; attempt < 2; attempt++) {
            const sideSign = trySide
            trySide = -trySide
            const candidateOffset = offset + extraOffset
            const x = base.x + base.nx * candidateOffset * sideSign
            const y = base.y + base.ny * candidateOffset * sideSign
            let rotation = -Math.atan2(base.dy, base.dx)
            if (sideSign > 0) rotation += Math.PI
            const scale = scaleMin + rng() * (scaleMax - scaleMin)
            const shade = rng()
            const effectiveFootprint = footprint * scale
            if (!storySpotFree(x, y, maxSlope, minPlaceDistance, effectiveFootprint)) continue
            if (
              !footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones)
            ) {
              continue
            }
            storySpots.push({ x, y, radius: effectiveFootprint })
            clearNaturalAround(x, y, effectiveFootprint * 0.85)
            buckets[kind].push({ x, y, rotation, scale, shade })
            return true
          }
        }
      }
      return false
    }
    // One finned roadside diner on the highway/regional approach to each major town.
    for (const place of terrainAtlas.places) {
      if (place.role !== 'major-town') continue
      for (const route of roadsFromPlace(place.id)) {
        if (
          placeStoryAlongRoute(
            'diner',
            route,
            place.id,
            [3.5, 4.6, 5.8, 7.0],
            2.55,
            0.22,
            3.5,
            1.35,
            1.16,
            1.28
          )
        ) {
          break
        }
      }
    }
    // Ruined pre-war suburban blocks sit just outside major towns, preferring local roads;
    // if a constrained town corridor cannot fit one, fall back to an outlying settlement.
    const placeSuburb = (place: TerrainPlace, distances: readonly number[]) => {
      const routes = roadsFromPlace(place.id).sort((left, right) => {
        const rank = (route: TerrainRoute) =>
          route.roadClass === 'local' ? 0 : route.roadClass === 'regional' ? 1 : 2
        return rank(left) - rank(right)
      })
      for (const route of routes) {
        if (
          placeStoryAlongRoute(
            'suburbBlock',
            route,
            place.id,
            distances,
            2.9,
            0.2,
            3.2,
            1.58,
            1.06,
            1.18
          )
        ) {
          return true
        }
      }
      return false
    }
    for (const place of terrainAtlas.places) {
      if (place.role !== 'major-town') continue
      placeSuburb(place, [4.8, 5.7, 6.6, 7.4])
    }
    if (buckets.suburbBlock.length < 3) {
      for (const place of terrainAtlas.places) {
        if (buckets.suburbBlock.length >= 3) break
        if (place.role !== 'minor-settlement') continue
        placeSuburb(place, [4.6, 5.5, 6.4])
      }
    }
    const placeRoadStoryCandidates = (
      kind: 'diner' | 'billboard' | 'bubbleCar' | 'serviceStation' | 'pylon',
      routeFilter: (route: TerrainRoute) => boolean,
      minLength: number,
      candidatesPerRoute: (length: number) => number,
      offset: number,
      maxSlope: number,
      scaleMin: number,
      scaleMax: number,
      rotationMode: 'panel' | 'along',
      minPlaceDistance: number,
      footprint: number,
      maxCount: number
    ) => {
      const candidates: { route: TerrainRoute; distance: number; side: number }[] = []
      for (const route of terrainAtlas.roads) {
        if (route.kind !== 'road' || !routeFilter(route)) continue
        if (route.length < minLength) continue
        const perRouteCount = candidatesPerRoute(route.length)
        const span = route.length / perRouteCount
        for (let index = 0; index < perRouteCount; index++) {
          candidates.push({
            route,
            distance: span * (index + 0.3 + rng() * 0.4),
            side: rng() < 0.5 ? 1 : -1,
          })
        }
      }
      for (let index = candidates.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(rng() * (index + 1))
        const swap = candidates[index]
        candidates[index] = candidates[swapIndex]
        candidates[swapIndex] = swap
      }
      let placed = 0
      for (const candidate of candidates) {
        if (placed >= maxCount) break
        const base = routePointFrom(candidate.route, null, candidate.distance)
        if (!base) continue
        const x = base.x + base.nx * offset * candidate.side
        const y = base.y + base.ny * offset * candidate.side
        let rotation =
          rotationMode === 'panel' ? Math.atan2(base.dx, base.dy) : -Math.atan2(base.dy, base.dx)
        if (rotationMode === 'along' && rng() < 0.5) rotation += Math.PI
        const scale = scaleMin + rng() * (scaleMax - scaleMin)
        const shade = rng()
        const effectiveFootprint = footprint * scale
        if (!storySpotFree(x, y, maxSlope, minPlaceDistance, effectiveFootprint)) continue
        if (!footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones)) {
          continue
        }
        storySpots.push({ x, y, radius: effectiveFootprint })
        clearNaturalAround(x, y, effectiveFootprint * 0.85)
        buckets[kind].push({ x, y, rotation, scale, shade })
        placed++
      }
    }
    // Constrained town approaches can run out of clear sites on the new coastline.
    const missingDiners =
      terrainAtlas.places.filter((p) => p.role === 'major-town').length - buckets.diner.length
    if (missingDiners > 0)
      placeRoadStoryCandidates(
        'diner',
        isHighwayOrRegional,
        6,
        () => 3,
        2.55,
        0.22,
        1.16,
        1.28,
        'along',
        3.5,
        1.35,
        missingDiners
      )
    placeRoadStoryCandidates(
      'serviceStation',
      isHighwayOrRegional,
      6,
      () => 1,
      2.15,
      0.22,
      0.96,
      1.08,
      'along',
      2.8,
      0.95,
      3
    )
    placeRoadStoryCandidates(
      'pylon',
      isHighway,
      6,
      () => 1,
      1.9,
      0.3,
      0.9,
      1.04,
      'along',
      2.0,
      0.6,
      4
    )
    placeRoadStoryCandidates(
      'billboard',
      isHighwayOrRegional,
      4.5,
      () => 1,
      3.0,
      0.22,
      1.14,
      1.3,
      'panel',
      2.8,
      1.2,
      6
    )
    placeRoadStoryCandidates(
      'bubbleCar',
      isHighwayOrRegional,
      4,
      (length) => (length >= 20 ? 2 : 1),
      1.78,
      0.25,
      1.02,
      1.22,
      'along',
      2.1,
      0.68,
      9
    )
    // A few bulbous wrecks also sit around the M7b service stations.
    for (const station of [...buckets.serviceStation]) {
      if (buckets.bubbleCar.length >= 12) break
      for (let attempt = 0; attempt < 16; attempt++) {
        const angle = rng() * tau
        const distance = 1.5 + rng() * 0.55
        const x = station.x + Math.cos(angle) * distance
        const y = station.y + Math.sin(angle) * distance
        const rotation = rng() * tau
        const scale = 0.98 + rng() * 0.18
        const shade = rng()
        const effectiveFootprint = 0.62 * scale
        if (!storySpotFree(x, y, 0.28, 1.9, effectiveFootprint)) continue
        if (
          !footprintClearOfRoutes(x, y, rotation, 'bubbleCar', scale, routeSegments, clearanceZones)
        ) {
          continue
        }
        storySpots.push({ x, y, radius: effectiveFootprint })
        clearNaturalAround(x, y, effectiveFootprint * 0.85)
        buckets.bubbleCar.push({ x, y, rotation, scale, shade })
        break
      }
    }

    // M9b post-war settlement life: dense reuse of the existing structure kit
    // plus scrap walls, brahmin pens, Divide farm plots and Stackyards/Rust
    // salvage/freight yards. Everything is instanced detail, seeded and clear of
    // roads, pins, story landmarks and each other.
    const kindRadius = (kind: DetailKind, scale: number): number => {
      const footprint = DETAIL_FOOTPRINTS[kind]
      return footprint ? Math.hypot(footprint.halfWidth, footprint.halfDepth) * scale : 0.35
    }
    const occupied: {
      kind: DetailKind
      x: number
      y: number
      rotation: number
      scale: number
      radius: number
    }[] = []
    for (const kind of DETAIL_KINDS) {
      if (!DETAIL_FOOTPRINTS[kind]) continue
      for (const item of buckets[kind]) {
        occupied.push({ ...item, kind, radius: kindRadius(kind, item.scale) })
      }
    }
    const settlementSpotFree = (
      x: number,
      y: number,
      rotation: number,
      kind: DetailKind,
      scale: number,
      maxSlope: number,
      minPlaceDistance: number
    ): boolean => {
      if (x < 2 || x > this.size - 2 || y < 2 || y > this.size - 2) return false
      if (!footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones)) {
        return false
      }
      if (!footprintTerrainValid(x, y, rotation, kind, scale, maxSlope)) return false
      const radius = kindRadius(kind, scale)
      for (const place of terrainAtlas.places) {
        if (Math.hypot(x - place.x, y - place.y) < minPlaceDistance) return false
      }
      for (const spot of storySpots) {
        if (Math.hypot(x - spot.x, y - spot.y) < radius + spot.radius + 0.12) return false
      }
      for (const item of occupied) {
        if (Math.hypot(x - item.x, y - item.y) < radius + item.radius + 0.1) return false
      }
      for (const [ux, uy] of usedRoadside) {
        if (Math.hypot(x - ux, y - uy) < radius + 0.45) return false
      }
      return true
    }
    const registerSettlementItem = (
      kind: DetailKind,
      x: number,
      y: number,
      rotation: number,
      scale: number,
      shade: number
    ) => {
      buckets[kind].push({ x, y, rotation, scale, shade })
      occupied.push({ kind, x, y, rotation, scale, radius: kindRadius(kind, scale) })
    }
    const placeNearPlace = (
      place: TerrainPlace,
      kind: DetailKind,
      scaleMin: number,
      scaleMax: number,
      minRadius: number,
      maxRadius: number,
      maxSlope: number,
      minPlaceDistance: number,
      attempts: number,
      tangent = false
    ): boolean => {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const angle = rng() * tau
        const radius = minRadius + Math.sqrt(rng()) * (maxRadius - minRadius)
        const x = place.x + Math.cos(angle) * radius
        const y = place.y + Math.sin(angle) * radius
        const rotation = tangent ? -angle - Math.PI / 2 : rng() * tau
        const scale = scaleMin + rng() * (scaleMax - scaleMin)
        const shade = rng()
        if (settlementSpotFree(x, y, rotation, kind, scale, maxSlope, minPlaceDistance)) {
          registerSettlementItem(kind, x, y, rotation, scale, shade)
          return true
        }
      }
      return false
    }

    // Strongholds and militia posts first: houses, pens and turbines can settle for whatever ground is left.
    for (const { place, kind } of surveyedTerritories(territories, terrainAtlas.places)) {
      if (buckets[kind].length) continue
      if (!placeNearPlace(place, kind, 0.86, 1.04, 1.7, 4.3, 0.22, 1.6, 240))
        placeNearPlace(place, kind, 0.65, 0.82, 2, 6, 0.3, 1.45, 600)
      // Leave a short sightline from the inspection camera to the entrance.
      for (const site of buckets[kind]) {
        const x = site.x + 1.34 * Math.sin(site.rotation + 0.38)
        const y = site.y + 1.34 * Math.cos(site.rotation + 0.38)
        buckets.tree = buckets.tree.filter((tree) => Math.hypot(tree.x - x, tree.y - y) > 1.65)
      }
    }

    for (const place of terrainAtlas.places) {
      if (place.id === 'tidewater' || place.id === 'divide-minor-settlement-01')
        placeNearPlace(place, 'militiaPost', 0.74, 0.86, 2, 5.3, 0.24, 1.4, 500)
    }

    const coveragePlan: Partial<Record<string, { kind: DetailKind; want: number }[]>> = {
      'major-town': [
        { kind: 'house', want: 4 },
        { kind: 'shack', want: 2 },
        { kind: 'watertower', want: 1 },
      ],
      'minor-settlement': [
        { kind: 'shack', want: 3 },
        { kind: 'house', want: 1 },
        { kind: 'watertower', want: 1 },
        { kind: 'tank', want: 1 },
      ],
      industry: [
        { kind: 'warehouse', want: 2 },
        { kind: 'chimney', want: 2 },
        { kind: 'tank', want: 2 },
      ],
      signal: [
        { kind: 'mast', want: 1 },
        { kind: 'house', want: 1 },
      ],
      ruin: [
        { kind: 'ruin', want: 2 },
        { kind: 'wreck', want: 1 },
      ],
      cache: [{ kind: 'stash', want: 1 }],
    }
    const coverageScale: Partial<Record<DetailKind, [number, number]>> = {
      house: [0.8, 1.15],
      shack: [0.85, 1.2],
      watertower: [0.78, 0.98],
      warehouse: [0.9, 1.1],
      mast: [1.0, 1.18],
      tank: [0.85, 1.1],
      chimney: [0.85, 1.15],
      tower: [0.78, 0.95],
      ruin: [0.85, 1.25],
      wreck: [0.8, 1.05],
      stash: [0.9, 1.1],
    }
    const coverageSlope: Partial<Record<DetailKind, number>> = {
      warehouse: 0.3,
      watertower: 0.3,
      house: 0.28,
      shack: 0.28,
      tank: 0.28,
      chimney: 0.3,
      tower: 0.3,
      mast: 0.32,
      ruin: 0.3,
      wreck: 0.3,
      stash: 0.32,
    }
    for (const place of terrainAtlas.places) {
      // Landmarks stand alone, but territory strongholds keep the rubble around them.
      if (siteLandmarks.has(place.id) && !territories.some((entry) => entry.id === place.id))
        continue
      const plan = coveragePlan[place.role]
      if (!plan) continue
      for (const entry of plan) {
        const scaleRange = coverageScale[entry.kind] ?? [0.9, 1.1]
        const maxSlope = coverageSlope[entry.kind] ?? 0.24
        let present = buckets[entry.kind].filter(
          (item) => Math.hypot(item.x - place.x, item.y - place.y) < 3.1
        ).length
        while (present < entry.want) {
          const placed = placeNearPlace(
            place,
            entry.kind,
            scaleRange[0],
            scaleRange[1],
            1.0,
            5.2,
            maxSlope,
            1.15,
            1000
          )
          if (!placed) break
          present += 1
        }
      }
    }

    // Divide farm plots hug riverbanks just outside the river-bank clearance so
    // they stay close to irrigation water without overlapping the channel.
    const placeFarmNearWater = (place: TerrainPlace, wanted: number) => {
      let farmCount = 0
      for (const river of riverCorridors) {
        if (farmCount >= wanted) break
        const dx = river.bx - river.ax
        const dy = river.by - river.ay
        const length = Math.hypot(dx, dy)
        if (length <= 0) continue
        const midX = (river.ax + river.bx) / 2
        const midY = (river.ay + river.by) / 2
        if (Math.hypot(midX - place.x, midY - place.y) > 28) continue
        for (let attempt = 0; attempt < 3 && farmCount < wanted; attempt++) {
          const scale = 0.96 + rng() * 0.16
          const rotation = -Math.atan2(dy, dx) + (rng() - 0.5) * 0.25
          const offset = river.clearance + 0.55 * scale + 0.06 + rng() * 0.45
          const riverSide = rng() < 0.5 ? 1 : -1
          const t = 0.15 + rng() * 0.7
          const px = river.ax + dx * t
          const py = river.ay + dy * t
          const x = px + (-dy / length) * offset * riverSide
          const y = py + (dx / length) * offset * riverSide
          const placeDistance = Math.hypot(x - place.x, y - place.y)
          if (placeDistance < 2.2 || placeDistance > 11.5) continue
          if (this.regionAtMap(x, y) !== 'divide') continue
          const shade = rng()
          if (!settlementSpotFree(x, y, rotation, 'farmPlot', scale, 0.2, 2.1)) continue
          registerSettlementItem('farmPlot', x, y, rotation, scale, shade)
          farmCount += 1
        }
      }
      return farmCount
    }
    const ruralRegions = new Set(['divide', 'juniper', 'saltmarsh', 'ashen'])
    for (const place of terrainAtlas.places) {
      if (place.regionId !== 'divide') continue
      if (place.role !== 'major-town' && place.role !== 'minor-settlement') continue
      placeFarmNearWater(place, 2)
    }
    for (const place of terrainAtlas.places) {
      if (!ruralRegions.has(place.regionId)) continue
      const ruralPen =
        place.role === 'minor-settlement' ||
        (place.role === 'major-town' &&
          (place.regionId === 'divide' || place.regionId === 'juniper'))
      if (!ruralPen) continue
      placeNearPlace(place, 'brahminPen', 0.95, 1.15, 2.5, 4.1, 0.22, 2.2, 55)
    }

    // Stackyards and Rust Valley salvage yards + freight infrastructure.
    for (const place of terrainAtlas.places) {
      if (place.regionId !== 'rust' && place.regionId !== 'stackyards') continue
      if (
        place.role !== 'major-town' &&
        place.role !== 'minor-settlement' &&
        place.role !== 'industry'
      ) {
        continue
      }
      placeNearPlace(place, 'salvageYard', 0.92, 1.08, 2.6, 4.2, 0.24, 2.3, 400)
    }
    const freightPlaceIds = [
      'stackyards-industry-01',
      'bazaar',
      'rust-major-town-01',
      'foundry',
      'rust-industry-01',
      'stackyards-minor-settlement-01',
    ]
    for (const id of freightPlaceIds) {
      const place = terrainAtlas.places.find((entry) => entry.id === id)
      if (!place) continue
      placeNearPlace(place, 'freightDepot', 0.9, 1.06, 3.0, 6.5, 0.22, 2.8, 400)
    }

    // Partial fortified scrap-wall rings around settlements, woven around roads
    // and existing structures with seeded breaks for gates and sightlines.
    for (const place of terrainAtlas.places) {
      if (place.role !== 'major-town' && place.role !== 'minor-settlement') continue
      const target = place.role === 'major-town' ? 8 : 4
      const angleOffset = rng() * tau
      let wallCount = 0
      for (let step = 0; step < target * 12 && wallCount < target; step++) {
        const angle =
          angleOffset + ((step % (target * 2)) / (target * 2)) * tau + (rng() - 0.5) * 0.2
        const radii = [2.35, 2.75, 3.15, 3.55, 3.95, 4.35, 4.75, 5.15, 5.55]
        for (const radius of radii) {
          const x = place.x + Math.cos(angle) * radius
          const y = place.y + Math.sin(angle) * radius
          const rotation = -angle - Math.PI / 2
          const scale = 0.94 + rng() * 0.24
          const shade = rng()
          if (!settlementSpotFree(x, y, rotation, 'scrapWall', scale, 0.27, 1.65)) continue
          registerSettlementItem('scrapWall', x, y, rotation, scale, shade)
          wallCount += 1
          break
        }
      }
    }

    // One hero Red Rocket-style truck stop on a highway/regional corridor. It
    // uses its own seeded RNG so the established M9a/M9b scatter layout stays
    // unchanged while the landmark is placed clear of routes and places.
    const redRocketRng = seededRandom(`${terrainAtlas.seed}:red-rocket-v1`)
    const redRocketRoutes = terrainAtlas.roads
      .filter(
        (route) =>
          route.kind === 'road' &&
          (route.roadClass === 'highway' || route.roadClass === 'regional') &&
          route.length >= 6
      )
      .sort(
        (left, right) =>
          (left.roadClass === 'highway' ? 0 : 1) - (right.roadClass === 'highway' ? 0 : 1) ||
          right.length - left.length
      )
    let redRocketPlaced = false
    for (const route of redRocketRoutes) {
      if (redRocketPlaced) break
      for (const fraction of [0.32, 0.5, 0.68, 0.22, 0.78]) {
        if (redRocketPlaced) break
        const base = routePointFrom(route, null, route.length * fraction)
        if (!base) continue
        for (const routeSide of [1, -1] as const) {
          if (redRocketPlaced) break
          for (const offset of [2.28, 2.42]) {
            if (redRocketPlaced) break
            const x = base.x + base.nx * offset * routeSide
            const y = base.y + base.ny * offset * routeSide
            const rotation = -Math.atan2(base.dy, base.dx) + (routeSide > 0 ? Math.PI : 0)
            const scale = 0.96 + redRocketRng() * 0.1
            const shade = redRocketRng()
            if (!settlementSpotFree(x, y, rotation, 'redRocket', scale, 0.22, 3.0)) continue
            registerSettlementItem('redRocket', x, y, rotation, scale, shade)
            redRocketPlaced = true
          }
        }
      }
    }

    // M10 nuclear aftermath: localized ash piles, toxic runoff pools and dead
    // vegetation driven by the same deterministic hazard field as route danger.
    const falloutSpotFree = (
      x: number,
      y: number,
      rotation: number,
      kind: DetailKind,
      scale: number,
      maxSlope: number
    ): boolean => {
      if (x < 2 || x > this.size - 2 || y < 2 || y > this.size - 2) return false
      if (!footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones)) {
        return false
      }
      if (!footprintTerrainValid(x, y, rotation, kind, scale, maxSlope)) return false
      const radius = kindRadius(kind, scale)
      for (const spot of storySpots) {
        if (Math.hypot(x - spot.x, y - spot.y) < radius + spot.radius + 0.08) return false
      }
      for (const item of occupied) {
        if (Math.hypot(x - item.x, y - item.y) < radius + item.radius + 0.08) return false
      }
      for (const [ux, uy] of usedRoadside) {
        if (Math.hypot(x - ux, y - uy) < radius + 0.45) return false
      }
      return true
    }
    for (const zone of hazardZones) {
      const ashWanted = zone.kind === 'blast' ? 18 : zone.kind === 'industry' ? 5 : 3
      let ashPlaced = 0
      for (let attempt = 0; attempt < ashWanted * 18 && ashPlaced < ashWanted; attempt++) {
        const angle = rng() * tau
        const radius = zone.radius * (0.12 + Math.sqrt(rng()) * 0.88)
        const x = zone.x + Math.cos(angle) * radius
        const y = zone.y + Math.sin(angle) * radius
        const rotation = rng() * tau
        const scale = 0.72 + rng() * 0.55
        const shade = rng()
        if (!falloutSpotFree(x, y, rotation, 'ashPile', scale, 0.32)) continue
        registerSettlementItem('ashPile', x, y, rotation, scale, shade)
        ashPlaced += 1
      }
      const poolWanted = zone.kind === 'blast' ? 4 : zone.kind === 'industry' ? 2 : 1
      let poolsPlaced = 0
      for (let attempt = 0; attempt < poolWanted * 24 && poolsPlaced < poolWanted; attempt++) {
        const angle = rng() * tau
        const radius = zone.radius * (0.08 + Math.sqrt(rng()) * 0.82)
        const x = zone.x + Math.cos(angle) * radius
        const y = zone.y + Math.sin(angle) * radius
        const rotation = rng() * tau
        const scale = 0.78 + rng() * 0.42
        const shade = rng()
        if (!falloutSpotFree(x, y, rotation, 'toxicPool', scale, 0.18)) continue
        registerSettlementItem('toxicPool', x, y, rotation, scale, shade)
        poolsPlaced += 1
      }
    }
    const deadTreeSpotFree = (x: number, y: number): boolean => {
      if (x < 2 || x > this.size - 2 || y < 2 || y > this.size - 2) return false
      if (!terrainValid(x, y, 0.28, false)) return false
      const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
      if (roadMask[iy * width + ix]) return false
      const radius = 0.32
      for (const spot of storySpots) {
        if (Math.hypot(x - spot.x, y - spot.y) < radius + spot.radius + 0.06) return false
      }
      for (const item of occupied) {
        if (Math.hypot(x - item.x, y - item.y) < radius + item.radius + 0.05) return false
      }
      return true
    }
    for (const zone of hazardZones) {
      const wanted = zone.kind === 'blast' ? 16 : zone.kind === 'industry' ? 4 : 2
      let placed = 0
      for (let attempt = 0; attempt < wanted * 20 && placed < wanted; attempt++) {
        const angle = rng() * tau
        const radius = zone.radius * (0.08 + Math.sqrt(rng()) * 0.86)
        const x = zone.x + Math.cos(angle) * radius
        const y = zone.y + Math.sin(angle) * radius
        if (!deadTreeSpotFree(x, y)) continue
        buckets.deadTree.push({
          x,
          y,
          rotation: rng() * tau,
          scale: 0.75 + rng() * 0.65,
          shade: rng(),
        })
        placed += 1
      }
    }
    const deadConversions: DetailItem[] = []
    buckets.tree = buckets.tree.filter((item) => {
      if (contaminationAt(item.x, item.y) <= 0.24) return true
      if (rng() < 0.7) {
        deadConversions.push({
          ...item,
          rotation: item.rotation + (rng() - 0.5) * 0.6,
          scale: item.scale * 0.88,
        })
      }
      return false
    })
    buckets.deadTree.push(...deadConversions)
    buckets.bush = buckets.bush.filter((item) => contaminationAt(item.x, item.y) <= 0.34)

    // Place inhabited details last so older worlds retain their existing scatter.
    for (const place of terrainAtlas.places) {
      if (place.role !== 'major-town' && place.role !== 'minor-settlement') continue
      placeNearPlace(place, 'campfire', 0.9, 1.12, 1.25, 4.4, 0.09, 1.15, 180)
      if (
        place.role === 'major-town' ||
        place.regionId === 'divide' ||
        place.regionId === 'saltmarsh'
      ) {
        placeNearPlace(place, 'windTurbine', 0.9, 1.15, 2.5, 6, 0.16, 1.5, 240)
      }
    }

    for (const post of buckets.militiaPost) clearNaturalAround(post.x, post.y, 1.4)
    const wetRandom = seededRandom(terrainAtlas.seed + ':wetlands')
    const scatterBank = (
      kind: 'cypress' | 'reeds' | 'rock' | 'lilies',
      x: number,
      y: number,
      scale: number
    ) => {
      const cell =
        Math.floor((y * height) / this.size) * width + Math.floor((x * width) / this.size)
      if (
        roadMask[cell] ||
        placeMask[cell] ||
        x < 0.5 ||
        y < 0.5 ||
        x > this.size - 0.5 ||
        y > this.size - 0.5
      )
        return
      buckets[kind].push({ x, y, scale, rotation: wetRandom() * tau, shade: wetRandom() })
    }
    for (let i = 0; i < waterBytes.length; i++) {
      const wet = waterBytes[i] > 0
      if (!wet && biomes[biomeBytes[i]] !== 'marsh') continue
      const x = (((i % width) + 0.5) * this.size) / width
      const y = ((Math.floor(i / width) + 0.5) * this.size) / height
      const density = swampAt(swampCenter, x, y)
      if (!density || wetRandom() > 0.2 * density) continue
      // Keep a winding strip of open water through the flooded forest.
      if (wet && Math.abs(x - swampCenter!.x - 0.74 * Math.sin(y * 1.33)) < 0.94) continue
      const roll = wetRandom()
      const kind = wet && roll < 0.38 ? 'lilies' : roll > 0.84 ? 'cypress' : 'reeds'
      scatterBank(kind, x, y, 0.66 + wetRandom() * 0.56)
    }
    // Group gravel bars and reed beds along one bank of each sampled reach.
    for (const segment of this.riverSegments) {
      if (wetRandom() > 0.18) continue
      const dx = segment.bx - segment.ax
      const dy = segment.by - segment.ay
      const length = Math.hypot(dx, dy)
      if (length < 0.25) continue
      const bankSide = wetRandom() < 0.5 ? -1 : 1
      const stones = wetRandom() < 0.64
      for (let i = 0; i < 3; i++) {
        const offset = ((segment.half + wetRandom() * 0.17) * bankSide) / length
        const x = segment.ax + (dx * (i + 0.5)) / 3 - dy * offset
        const y = segment.ay + (dy * (i + 0.5)) / 3 + dx * offset
        if (!terrainValid(x, y, 0.19) || contaminationAt(x, y) > 0.24) continue
        scatterBank(stones ? 'rock' : 'reeds', x, y, (stones ? 0.24 : 0.52) + wetRandom() * 0.32)
      }
    }
    for (const area of themedAreas) {
      const scenery = THEME_SCENERY[area.theme]
      if (!scenery) continue
      const random = seededRandom(`${terrainAtlas.seed}:${area.theme}:${area.x},${area.y}`)
      const { trees, treesAbove = 0, feature } = scenery
      if (trees) {
        const [ordinary, themed]: DetailItem[][] = [[], []]
        for (const item of buckets.tree) {
          const dx = Math.min(item.x - area.x, area.x + area.size - item.x)
          const dy = Math.min(item.y - area.y, area.y + area.size - item.y)
          const inland = Math.min(dx, dy)
          const cell =
            Math.floor((item.y * height) / this.size) * width +
            Math.floor((item.x * width) / this.size)
          const swap =
            inland > 0 &&
            elevationBytes[cell] / 255 >= treesAbove &&
            random() < smoothstep(0, area.size * 0.3, inland)
          ;(swap ? themed : ordinary).push(item)
        }
        buckets.tree = ordinary
        buckets[trees].push(...themed)
      }
      if (!feature) continue
      const { kind, count, on, scale: range } = feature
      const placed: DetailItem[] = []
      for (let attempt = 0; attempt < count * 12 && placed.length < count; attempt++) {
        const x = area.x + random() * area.size
        const y = area.y + random() * area.size
        const rotation = random() * tau
        const scale = range[0] + random() * (range[1] - range[0])
        const radius = kindRadius(kind, scale)
        const corners = [-radius, radius].flatMap((dx) =>
          [-radius, radius].map((dy) => [x + dx, y + dy] as const)
        )
        const fits = corners.every(([cx, cy]) => {
          if (cx < 0.5 || cy < 0.5 || cx > this.size - 0.5 || cy > this.size - 0.5) return false
          const cell =
            Math.floor((cy * height) / this.size) * width + Math.floor((cx * width) / this.size)
          if (voidBytes?.[cell] || placeMask[cell]) return false
          if (on === 'water') return waterBytes[cell] > 0
          return on.includes(biomes[biomeBytes[cell]]) && terrainValid(cx, cy, 0.3)
        })
        if (
          !fits ||
          !footprintClearOfRoutes(x, y, rotation, kind, scale, routeSegments, clearanceZones) ||
          [...occupied, ...storySpots].some(
            (spot) => Math.hypot(x - spot.x, y - spot.y) < radius + spot.radius
          ) ||
          placed.some(
            (item) =>
              Math.hypot(x - item.x, y - item.y) < radius + kindRadius(kind, item.scale) + 0.15
          )
        )
          continue
        placed.push({ x, y, rotation, scale, shade: random() })
      }
      buckets[kind].push(...placed)
    }
    for (const fire of buckets.campfire) clearNaturalAround(fire.x, fire.y, 1.2 * fire.scale)

    // Global exact rotated-footprint vegetation clearing: remove trees, bushes,
    // rocks and dead trees inside any placed structure/story footprint.
    const footprintItems: {
      x: number
      y: number
      cos: number
      sin: number
      halfWidth: number
      halfDepth: number
      maxRadius: number
    }[] = []
    for (const kind of DETAIL_KINDS) {
      const footprint = DETAIL_FOOTPRINTS[kind]
      if (!footprint) continue
      for (const item of buckets[kind]) {
        const halfWidth = footprint.halfWidth * item.scale + 0.14
        const halfDepth = footprint.halfDepth * item.scale + 0.14
        footprintItems.push({
          x: item.x,
          y: item.y,
          cos: Math.cos(item.rotation),
          sin: Math.sin(item.rotation),
          halfWidth,
          halfDepth,
          maxRadius: Math.hypot(halfWidth, halfDepth),
        })
      }
    }
    const outsideAllFootprints = (item: DetailItem): boolean => {
      for (const footprint of footprintItems) {
        const dx = item.x - footprint.x
        const dy = item.y - footprint.y
        if (dx * dx + dy * dy > footprint.maxRadius * footprint.maxRadius) continue
        const localX = dx * footprint.cos - dy * footprint.sin
        const localZ = dx * footprint.sin + dy * footprint.cos
        if (Math.abs(localX) <= footprint.halfWidth && Math.abs(localZ) <= footprint.halfDepth) {
          return false
        }
      }
      return true
    }
    for (const kind of naturalKinds) {
      buckets[kind] = buckets[kind].filter(outsideAllFootprints)
    }

    const white = new THREE.Color(0xffffff)
    for (const kind of DETAIL_KINDS) {
      const items = buckets[kind]
      const capacity =
        items.length +
        (Object.hasOwn(sceneryPalette, kind)
          ? (this.callbacks?.editCapacity ??
            this.scenery?.filter((p) => p.kind === kind).length ??
            0)
          : 0)
      if (!capacity) continue
      const asset = DETAIL_ASSETS[kind]
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: asset.roughness,
        metalness: asset.metalness,
        emissive: new THREE.Color(asset.emissive ?? 0x000000),
        emissiveIntensity: asset.emissiveIntensity ?? 0,
      })
      const mesh = new THREE.InstancedMesh(asset.builder(), material, capacity)
      mesh.name = `detail-${kind}`
      mesh.frustumCulled = false
      mesh.castShadow = asset.castShadow
      mesh.receiveShadow = true
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.setColorAt(0, white)
      this.detailGroup.add(mesh)
      this.detailSpecs.push({ kind, mesh, items })
    }
  }

  // Keep the procedural silhouettes until the Blender kit arrives. Swapping only
  // geometry preserves the instance transforms, visibility mask and shadow settings.
  private async loadLandmarks(): Promise<void> {
    const { scene } = await new GLTFLoader().loadAsync(landmarkUrl)
    for (const model of scene.children) {
      if (!(model instanceof THREE.Mesh)) continue
      const spec = this.detailSpecs.find(({ kind }) => kind === model.name)
      if (!this.disposed && spec) {
        // The compact GLB shares vertices and omits normals. Split sharp edges for flat shading.
        const geometry = model.geometry.toNonIndexed()
        geometry.computeVertexNormals()
        spec.mesh.geometry.dispose()
        spec.mesh.geometry = geometry
      }
      model.geometry.dispose()
      if (Array.isArray(model.material)) model.material.forEach((material) => material.dispose())
      else model.material.dispose()
    }
    if (!this.disposed) this.renderer.shadowMap.needsUpdate = true
  }

  generatedStructures() {
    return this.detailSpecs.flatMap(({ kind, items }) =>
      DETAIL_FOOTPRINTS[kind] ? items.map(({ x, y, scale }) => ({ kind, x, y, scale })) : []
    )
  }

  setScenery(items: NonNullable<TerrainAtlas['scenery']>) {
    this.scenery = items
    this.updateDetailVisibility()
  }

  highlight(x: number, y: number, radius: number, blocked: boolean) {
    if (!this.cursor) {
      this.cursor = new THREE.Mesh(
        new THREE.RingGeometry(0.945, 1, 48),
        new THREE.MeshBasicMaterial({
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.8,
        })
      )
      this.cursor.rotation.x = -Math.PI / 2
      this.cursor.renderOrder = 100
      this.scene.add(this.cursor)
    }
    this.cursor.visible = radius > 0
    if (!radius) return
    const [wx, wz] = this.mapToWorld(x, y)
    this.cursor.position.set(wx, this.surfaceAtMap(x, y) + 0.04, wz)
    this.cursor.scale.setScalar(Math.max(radius, 0.95))
    this.cursor.material.color.setHex(blocked ? 0xff5533 : 0x00ff55)
  }

  pick(event: PointerEvent) {
    this.handlePointerMove(event)
    return this.updateHover()
  }

  private updateDetailVisibility(): void {
    const { territories } = this.dataset
    for (const [hatch, spur] of this.vaultSpurs) spur.visible = this.isRevealedAt(hatch.x, hatch.y)
    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const rotation = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0)
    const color = new THREE.Color()
    const clearings = this.scenery.map((p) => ({
      x: p.x,
      y: p.y,
      squared: (sceneryRadius(p) + 0.12) ** 2,
    }))
    for (const spec of this.detailSpecs) {
      const territoryIndex = territories.findIndex((t) => t.kind === spec.kind)
      let visibleCount = 0
      const added = this.scenery
        .filter((p) => p.kind === spec.kind)
        .map((p) => ({ ...p, shade: 0.65 }))
      const natural = this.scenery.length > 0 && naturalKinds.some((kind) => kind === spec.kind)
      for (const item of added.length ? [...spec.items, ...added] : spec.items) {
        if (natural && clearings.some((p) => (item.x - p.x) ** 2 + (item.y - p.y) ** 2 < p.squared))
          continue
        if (territoryIndex >= 0 && !this.territoryZones[territoryIndex].z) continue
        if (!this.isRevealedAt(item.x, item.y)) continue
        const [worldX, worldZ] = this.mapToWorld(item.x, item.y)
        position.set(
          worldX,
          this.surfaceAtMap(item.x, item.y) + (spec.kind === 'lilies' ? 0.019 : -0.02),
          worldZ
        )
        rotation.setFromAxisAngle(up, item.rotation)
        scale.setScalar(item.scale)
        matrix.compose(position, rotation, scale)
        spec.mesh.setMatrixAt(visibleCount, matrix)
        const shade = item.shade
        if (spec.kind === 'rock')
          color.setRGB(0.82 + 0.28 * shade, 0.8 + 0.26 * shade, 0.76 + 0.26 * shade)
        else if (spec.kind === 'tree' || spec.kind === 'bush')
          color.setRGB(0.8 + 0.34 * shade, 0.86 + 0.28 * shade, 0.78 + 0.28 * shade)
        else if (spec.kind === 'deadTree')
          color.setRGB(0.78 + 0.28 * shade, 0.74 + 0.24 * shade, 0.68 + 0.22 * shade)
        else if (spec.kind === 'wreck' || spec.kind === 'ruin')
          color.setRGB(0.84 + 0.26 * shade, 0.8 + 0.22 * shade, 0.72 + 0.2 * shade)
        else color.setRGB(0.86 + 0.22 * shade, 0.84 + 0.2 * shade, 0.8 + 0.2 * shade)
        spec.mesh.setColorAt(visibleCount, color)
        visibleCount++
      }
      spec.mesh.count = visibleCount
      spec.mesh.instanceMatrix.needsUpdate = true
      if (spec.mesh.instanceColor) spec.mesh.instanceColor.needsUpdate = true
    }
    this.renderer.shadowMap.needsUpdate = true
  }

  updateReveal(state: RevealState): void {
    const { terrainAtlas, territories } = this.dataset
    const size = Math.round(2.56 * this.size)
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d')
    if (!context) return
    context.fillStyle = state.clearAll ? '#fff' : '#000'
    context.fillRect(0, 0, size, size)
    if (!state.clearAll) {
      const toPixel = (value: number) => (value / this.size) * size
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
    this.revealClearAll = Boolean(state.clearAll)
    for (const zone of this.territoryZones) zone.set(0, 0, 0, 0)
    for (const entry of surveyedTerritories(
      territories,
      state.clearAll ? terrainAtlas.places : state.knownPlaces
    )) {
      this.territoryZones[entry.index].set(
        ...this.mapToWorld(entry.place.x, entry.place.y),
        entry.radius,
        entry.kind === 'atomShrine'
          ? 1
          : entry.kind === 'enclave' || entry.kind === 'railroad'
            ? -1
            : 0
      )
    }
    this.updateDetailVisibility()
  }

  private isRevealedAt(x: number, y: number): boolean {
    if (this.revealClearAll || !this.fogVisible) return true
    if (!this.revealData || this.revealSize <= 0) return false
    const ix = clamp(Math.floor((x / this.size) * this.revealSize), 0, this.revealSize - 1)
    const iy = clamp(Math.floor((y / this.size) * this.revealSize), 0, this.revealSize - 1)
    return this.revealData[(iy * this.revealSize + ix) * 4] > 22
  }

  setZoomTier(tier: 'overview' | 'regional' | 'local'): void {
    for (const [roadClass, group] of this.roadClassGroups) {
      if (roadClass === 'local' || roadClass === 'trail') {
        group.visible = tier !== 'overview'
      }
    }
    if (this.regionLineMaterial) {
      this.regionLineMaterial.opacity = tier === 'local' ? 0.1 : 0.34
    }
  }

  setLayerVisibility(layer: keyof LayerVisibility, visible: boolean): void {
    if (layer === 'fog') {
      this.fogVisible = visible
      this.fogMesh.visible = visible
      this.updateDetailVisibility()
      return
    }
    if (layer === 'contours') {
      if (this.contoursEnabled === visible) return
      this.contoursEnabled = visible
      if (this.terrainMaterial) this.terrainMaterial.needsUpdate = true
      return
    }
    if (layer === 'details') {
      this.detailGroup.visible = visible
      this.vaultSpurGroup.visible = visible
      this.renderer.shadowMap.needsUpdate = true
      return
    }
    const object = this.layers.get(layer)
    if (object) object.visible = visible
  }

  setOverlayItems(items: readonly OverlayAnchor[]): void {
    this.overlayItems.clear()
    for (const item of items) this.overlayItems.set(item.id, item)
  }

  setPreviewRoute(points: readonly [number, number][] | null): void {
    const { terrainAtlas, elevationBytes } = this.dataset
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
    const dense = densify([...points], 0.6)
    const surface = (x: number, y: number) => this.surfaceAtMap(x, y)
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    let run: [number, number][] = []
    const flush = () => {
      if (run.length >= 2) {
        appendRibbon(
          this.half,
          positions,
          indices,
          run,
          0.44,
          0.24,
          surface,
          false,
          0,
          undefined,
          true,
          0.44
        )
      }
      run = []
    }
    for (const [x, y] of dense) {
      const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
      if (elevationBytes[iy * width + ix] / 255 >= this.dataset.tunnelLevel) flush()
      else run.push([x, y])
    }
    flush()
    if (positions.length === 0) return
    const mesh = meshFromRibbons(positions, indices, COLORS.preview, 0.3, 0.95, true)
    mesh.renderOrder = 5
    this.previewMesh = mesh
    this.scene.add(mesh)
  }

  setRaidVisible(visible: boolean): void {
    const { terrainAtlas } = this.dataset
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
        const [worldX, worldZ] = this.mapToWorld(x, y)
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

  toggleCaravan(): void {
    if (this.following) {
      this.stopFollowing()
      return
    }
    const target = this.caravans.nextTarget(this.previousCaravan)
    if (!target) return
    this.following = target
    this.previousCaravan = target.position
    const angle = target.heading - 1.12
    this.controls.target.copy(target.position)
    this.camera.position
      .copy(target.position)
      .add(new THREE.Vector3(5 * Math.sin(angle), 5.6, 5 * Math.cos(angle)))
    this.controls.update()
  }

  resetView(topDown = false, territoryOverview = false): void {
    this.stopFollowing()
    if (topDown) {
      this.camera.position.set(0, territoryOverview ? 178 : 148, 46).multiplyScalar(this.size / 100)
      this.controls.target.set(0, 3, 0)
    } else {
      this.camera.position.set(90, 90, 108).multiplyScalar(this.size / 100)
      this.controls.target.set(0, 3.5, 0)
    }
    this.camera.lookAt(this.controls.target)
    this.controls.update()
    this.reportCameraDistance()
  }

  inspectSwamp(): void {
    const { swampCenter } = this.dataset
    this.stopFollowing()
    if (!swampCenter) return
    const { x, y } = swampCenter
    this.controls.target.set(x - this.half, this.surfaceAtMap(x, y) + 0.35, y - this.half)
    this.camera.position.set(1, 4.3, 7.7).add(this.controls.target)
    this.controls.update()
    this.reportCameraDistance()
  }

  inspectLandmark(kind: DetailKind): void {
    const { territories } = this.dataset
    this.stopFollowing()
    const item = this.detailSpecs.find((spec) => spec.kind === kind)?.items[0]
    if (!item) return
    const [x, z] = this.mapToWorld(item.x, item.y)
    const angle = item.rotation + 0.38
    const height = territories.some((t) => t.kind === kind) ? item.scale * 1.42 : 0.55
    this.controls.target.set(x, this.surfaceAtMap(item.x, item.y) + height, z)
    this.camera.position
      .set(6 * Math.sin(angle), 4.25, 6 * Math.cos(angle))
      .add(this.controls.target)
    this.controls.update()
    this.reportCameraDistance()
  }

  focusOn(x: number, y: number, zoom?: number): void {
    this.stopFollowing()
    const targetX = clamp(x, 2, this.size - 2)
    const targetY = clamp(y, 2, this.size - 2)
    const [worldX, worldZ] = this.mapToWorld(targetX, targetY)
    const target = new THREE.Vector3(worldX, this.surfaceAtMap(targetX, targetY) + 1.2, worldZ)
    const offset = this.camera.position.clone().sub(this.controls.target)
    const distance = zoom ?? clamp(offset.length() * 0.5, 40, 66)
    offset.setLength(distance)
    this.controls.target.copy(target)
    this.camera.position.copy(target).add(offset)
    this.camera.lookAt(target)
    this.controls.update()
    this.reportCameraDistance()
  }

  private reportCameraDistance(): void {
    const distance = this.camera.position.distanceTo(this.controls.target)
    this.inspectionLight.intensity = 1.6 * clamp((16 - distance) / 8, 0, 1)
    this.inspectionLight.position.copy(this.camera.position)
    this.inspectionLight.target.position.copy(this.controls.target)
    if (Math.abs(distance - this.lastReportedDistance) < 0.5) return
    this.lastReportedDistance = distance
    this.callbacks.onCameraDistance?.(distance)
  }

  /**
   * The world as a flat map image, straight from above. Scenery leans north so its sides show, while the
   * ground stays in place, so map coordinates still land on the right pixel. Leaves the scene unusable for
   * live viewing: bake with a throwaway scene.
   */
  bakeMap(pixels: number, withPlaces: boolean): string {
    this.updateReveal({ knownPlaces: [], revealedRoads: [], clearAll: true })
    this.setLayerVisibility('fog', false)
    this.setLayerVisibility('regions', false)
    this.scene.fog = null
    const wild = new Set<string>([...naturalKinds, ...Object.keys(THEMED_GEOMETRY_BUILDERS)])
    const meshes = new Set<THREE.Object3D>(this.detailSpecs.map(({ mesh }) => mesh))
    for (const child of this.detailGroup.children) if (!meshes.has(child)) child.visible = false
    this.vaultSpurGroup.visible = withPlaces
    for (const { kind, mesh } of this.detailSpecs) {
      mesh.visible = withPlaces || wild.has(kind)
      mesh.frustumCulled = false
      const { array } = mesh.instanceMatrix
      for (let i = 0; i < mesh.count * 16; i += 16)
        for (const column of [0, 4, 8]) array[i + column + 2] -= BAKE_LEAN * array[i + column + 1]
      mesh.instanceMatrix.needsUpdate = true
    }
    const camera = new THREE.OrthographicCamera(
      -this.half,
      this.half,
      this.half,
      -this.half,
      1,
      400
    )
    camera.position.set(0, 200, 0)
    camera.up.set(0, 0, -1)
    camera.lookAt(0, 0, 0)
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(pixels, pixels, false)
    this.renderer.toneMappingExposure = 1.45
    this.renderer.shadowMap.needsUpdate = true
    this.renderer.render(this.scene, camera)
    return this.renderer.domElement.toDataURL('image/webp', 0.86)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.animationFrame)
    this.resizeObserver.disconnect()
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove)
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave)
    this.controls.removeEventListener('start', this.stopFollowing)
    this.controls.removeEventListener('change', this.handleControlsChange)
    this.controls.dispose()
    this.revealTexture?.dispose()
    this.scene.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose()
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
    // Fit the full country across narrow screens, including the rotated corners.
    this.camera.zoom = Math.min(1, this.camera.aspect / 1.35)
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

  private updateHover(): HoverInfo | undefined {
    const { terrainAtlas, waterBytes, swampCenter } = this.dataset
    if (!this.pointerInside) return undefined
    if (!this.hoverDirty) return undefined
    this.hoverDirty = false
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObject(this.terrainMesh, false)
    const hit = hits[0]
    if (!hit) {
      this.callbacks.onHover?.(null)
      return undefined
    }
    const x = clamp(hit.point.x + this.half, 0, this.size)
    const y = clamp(hit.point.z + this.half, 0, this.size)
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / this.size) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / this.size) * height), 0, height - 1)
    if (!this.isRevealedAt(x, y)) {
      this.callbacks.onHover?.(null)
      return undefined
    }
    const water = waterBytes[iy * width + ix] > 0
    const biome = this.biomeAtMap(x, y)
    const info = {
      x,
      y,
      elevation: hit.point.y / HEIGHT_SCALE,
      water,
      biome: swampAt(swampCenter, x, y) > 0.5 && (water || biome === 'marsh') ? 'swamp' : biome,
      regionId: this.regionAtMap(x, y),
    }
    this.callbacks.onHover?.(info)
    return info
  }

  private projectOverlays(): void {
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    const vector = new THREE.Vector3()
    this.callbacks.onProject?.('__frame__', 0, 0, false)
    for (const item of this.overlayItems.values()) {
      const [worldX, worldZ] = this.mapToWorld(item.x, item.y)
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
    this.callbacks.onProject?.('__frame_end__', 0, 0, false)
  }

  private animate = (): void => {
    if (this.disposed) return
    this.animationFrame = requestAnimationFrame(this.animate)
    const seconds = (performance.now() - this.startTime) / 1000
    this.waterTimeUniform.value = this.reducedMotion.matches ? 0 : seconds
    this.controls.update()
    const target = this.controls.target
    target.x = clamp(target.x, -46, 46)
    target.y = clamp(target.y, 0, 14)
    target.z = clamp(target.z, -46, 46)
    this.caravans.update(
      this.reducedMotion.matches ? 0 : seconds,
      this.detailGroup.visible && Boolean(this.layers.get('roads')?.visible),
      this.camera.position.distanceTo(target) < 75,
      this.isCaravanRevealed
    )
    const available = this.caravans.nextTarget()
    if (this.following && !this.following.visible) this.stopFollowing()
    if (this.following) {
      this.camera.position.sub(target)
      target.copy(this.following.position)
      target.y += 0.32
      this.camera.position.add(target)
    }
    this.callbacks.onCaravan?.(!!available, !!this.following)
    this.updateHover()
    this.reportCameraDistance()
    this.projectOverlays()
    if (this.detailGroup.visible) {
      this.updateEffects(
        seconds,
        this.camera.position.distanceTo(target),
        this.reducedMotion.matches
      )
    }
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

export function densify(points: readonly [number, number][], spacing: number): [number, number][] {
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
  worldHalf: number,
  positions: number[],
  indices: number[],
  points: readonly [number, number][],
  width: number,
  lift: number,
  surface: (x: number, y: number) => number,
  smooth = false,
  lateralOffset = 0,
  overrideHeights?: readonly number[],
  drapeEdges = false,
  referenceWidth?: number,
  scales?: readonly number[]
): void {
  if (points.length < 2) return
  const heights = overrideHeights ? [...overrideHeights] : points.map(([x, y]) => surface(x, y))
  if (smooth && !overrideHeights) {
    for (let pass = 0; pass < 2; pass++) {
      const copy = [...heights]
      for (let index = 1; index < heights.length - 1; index++) {
        heights[index] = (copy[index - 1] + copy[index] * 2 + copy[index + 1]) / 4
      }
    }
  }
  const base = positions.length / 3
  for (let index = 0; index < points.length; index++) {
    const scale = scales?.[index] ?? 1
    const half = (width * scale) / 2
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
    const leftOffset = lateralOffset - half
    const rightOffset = lateralOffset + half
    const worldX = x - worldHalf
    const worldZ = y - worldHalf
    let leftY: number
    let rightY: number
    if (drapeEdges && !overrideHeights) {
      const refHalf = Math.max(half, ((referenceWidth ?? width) * scale) / 2)
      const groundCenter = surface(x, y)
      const groundLeft = surface(x + nx * -refHalf, y + ny * -refHalf)
      const groundRight = surface(x + nx * refHalf, y + ny * refHalf)
      const groundAt = (offset: number) => {
        if (offset < 0) {
          if (-offset <= refHalf) {
            return groundCenter + (groundLeft - groundCenter) * (-offset / refHalf)
          }
          return surface(x + nx * offset, y + ny * offset)
        }
        if (offset <= refHalf) {
          return groundCenter + (groundRight - groundCenter) * (offset / refHalf)
        }
        return surface(x + nx * offset, y + ny * offset)
      }
      leftY = groundAt(leftOffset) + lift
      rightY = groundAt(rightOffset) + lift
    } else {
      const centerY = (heights[index] ?? surface(x, y)) + lift
      leftY = centerY
      rightY = centerY
    }
    positions.push(worldX + nx * leftOffset, leftY, worldZ + ny * leftOffset)
    positions.push(worldX + nx * rightOffset, rightY, worldZ + ny * rightOffset)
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

interface DetailScatterHost {
  dataset: TerrainDataset
  detailGroup: THREE.Group
  detailSpecs: DetailSpec[]
  riverSegments: RiverSegment[]
  regionPolygons: TerrainAtlasRegionPolygon[]
  buildDetailScatter: () => void
  routePieces(dense: [number, number][], route: TerrainRoute): RoutePiece[]
}

function createDetailScatterHost(dataset: TerrainDataset): DetailScatterHost {
  const { terrainAtlas } = dataset
  const host: DetailScatterHost = Object.create(TerrainScene.prototype)
  host.detailGroup = new THREE.Group()
  host.detailSpecs = []
  host.dataset = dataset
  host.riverSegments = buildRiverSegments(terrainAtlas)
  host.regionPolygons = terrainAtlas.regions.map((region) => ({
    id: region.id,
    polygon: region.polygon,
  }))
  return host
}

/** Deterministic scatter snapshot for placement regression tests (no WebGL context). */
export function collectDetailScatterData(dataset: TerrainDataset): Record<string, DetailItem[]> {
  const host = createDetailScatterHost(dataset)
  host.buildDetailScatter()
  return Object.fromEntries(host.detailSpecs.map((spec) => [spec.kind, spec.items]))
}

/** Corridor + actual bridge/tunnel portal zones used by the seeded scatter. */
export function buildDetailRouteFootprintData(dataset: TerrainDataset): {
  corridors: RouteFootprintCorridor[]
  zones: RouteFootprintZone[]
} {
  const host = createDetailScatterHost(dataset)
  const { terrainAtlas } = dataset
  const transport = buildRouteFootprintCorridors(
    terrainAtlas.roads,
    terrainAtlas.rails,
    (dense, route) => host.routePieces(dense, route)
  )
  return {
    corridors: [...transport.corridors, ...buildRiverFootprintCorridors(terrainAtlas)],
    zones: transport.zones,
  }
}
