import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'

export const THEMED_DETAIL_KINDS = [
  'sunkenHouse',
  'shipwreck',
  'charredPine',
  'snowPine',
  'mesaPillar',
  'glassShard',
  'grainSilo',
] as const
export type ThemedDetailKind = (typeof THEMED_DETAIL_KINDS)[number]

type Part = [shape: THREE.BufferGeometry, color: number]
const merge = (parts: Part[]) =>
  mergePainted(parts.map(([shape, color]) => paintGeometry(shape, color)))
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d)
const cone = (radius: number, height: number, sides: number) =>
  new THREE.ConeGeometry(radius, height, sides)
const tube = (top: number, bottom: number, height: number, sides: number) =>
  new THREE.CylinderGeometry(top, bottom, height, sides)

// The origin is the waterline: walls reach below it, the roof leans above it.
function buildSunkenHouse() {
  const parts: Part[] = [
    [box(1, 0.7, 0.76).translate(0, -0.13, 0), 0x86a29b],
    [box(1.03, 0.07, 0.79).translate(0, 0.01, 0), 0x3f5b4c],
    [box(0.2, 0.15, 0.02).translate(-0.26, 0.12, 0.385), 0x1d2a2c],
    [box(0.2, 0.15, 0.02).translate(0.26, 0.12, 0.385), 0x1d2a2c],
    [box(0.17, 0.44, 0.17).translate(0.3, 0.57, -0.1), 0x8b4b3a],
    [box(0.3, 0.02, 0.18).rotateX(0.72).translate(-0.2, 0.51, 0.22), 0x2c1f1a],
  ]
  for (const side of [-1, 1]) {
    parts.push([
      box(1.14, 0.06, 0.6)
        .rotateX(side * 0.72)
        .translate(0, 0.42, side * 0.21),
      side < 0 ? 0x934b37 : 0xa95a40,
    ])
  }
  // A plank walkway and a waving flag: somebody still lives on the roof.
  parts.push(
    [box(0.6, 0.03, 0.14).translate(0.76, 0.06, 0.1), 0x8a6a45],
    [tube(0.014, 0.014, 0.42, 4).translate(-0.42, 0.72, 0), 0x4b4234],
    [box(0.2, 0.12, 0.015).translate(-0.31, 0.86, 0), 0xe3b23c]
  )
  return merge(parts.map(([shape, color]) => [shape.rotateZ(0.09), color]))
}

function buildShipwreck() {
  const hull: Part[] = [
    [box(2.1, 0.6, 0.64), 0x8c4a32],
    [box(2.12, 0.13, 0.66).translate(0, 0.27, 0), 0x46525a],
    [
      cone(0.45, 0.72, 4)
        .rotateY(Math.PI / 4)
        .rotateZ(-Math.PI / 2)
        .translate(1.38, 0, 0),
      0x7b3f2c,
    ],
    [box(0.48, 0.52, 0.5).translate(-0.72, 0.58, 0), 0xc9bfa4],
    [box(0.5, 0.11, 0.52).translate(-0.72, 0.7, 0), 0x26343a],
    [tube(0.1, 0.12, 0.42, 8).translate(-0.76, 1.02, 0), 0xb6402f],
    [tube(0.02, 0.03, 0.85, 5).translate(0.62, 0.72, 0), 0x5c5142],
  ]
  for (const [x, color] of [
    [-0.12, 0x3f7a6d],
    [0.24, 0xc08a32],
    [0.88, 0x3b5f86],
  ]) {
    hull.push([box(0.31, 0.24, 0.46).translate(x, 0.45, 0), color])
  }
  return merge(
    hull.map(([shape, color]) => [shape.rotateX(0.2).rotateZ(0.15).translate(0, 0.08, 0), color])
  )
}

function buildCharredPine() {
  const parts: Part[] = [[tube(0.02, 0.085, 1.4, 6).translate(0, 0.7, 0), 0x1f1b19]]
  for (let i = 0; i < 9; i++) {
    const length = 0.42 - i * 0.034
    parts.push([
      cone(0.022, length, 4)
        .rotateZ(-1.95)
        .translate(length / 2, 0.45 + i * 0.1, 0)
        .rotateY(i * 2.4),
      i % 3 ? 0x2a2422 : 0x3a2c25,
    ])
  }
  // Embers at the foot, and one stubborn green shoot.
  parts.push(
    [cone(0.17, 0.09, 6).translate(0, 0.03, 0), 0x57301f],
    [cone(0.075, 0.27, 5).translate(0.13, 0.14, 0.07), 0x7fae3f]
  )
  return merge(parts)
}

function buildSnowPine() {
  const parts: Part[] = [[tube(0.05, 0.08, 0.34, 6).translate(0, 0.17, 0), 0x5a4432]]
  for (const [radius, y] of [
    [0.42, 0.42],
    [0.33, 0.7],
    [0.23, 0.96],
  ]) {
    parts.push(
      [cone(radius, 0.44, 7).translate(0, y, 0), 0x33564a],
      [cone(radius * 0.8, 0.33, 7).translate(0, y + 0.085, 0), 0xe6eff2]
    )
  }
  return merge(parts)
}

function buildMesaPillar() {
  const bands: [number, number, number][] = [
    [0.52, 0.34, 0xa9512f],
    [0.41, 0.28, 0xc4693b],
    [0.34, 0.36, 0x9c4529],
    [0.27, 0.25, 0xd98a52],
    [0.21, 0.3, 0xb4582f],
  ]
  const parts: Part[] = []
  let y = -0.12
  for (const [index, [radius, height, color]] of bands.entries()) {
    parts.push([
      tube(radius * 0.9, radius, height, 7)
        .rotateY(index)
        .translate(index * 0.018, y + height / 2, 0),
      color,
    ])
    y += height
  }
  // The harder capstone overhangs the soft rock that wore away beneath it.
  parts.push([tube(0.36, 0.3, 0.19, 7).translate(0.08, y + 0.09, 0), 0x7d3823])
  return merge(parts)
}

function buildGlassShard() {
  const parts: Part[] = [[tube(0.36, 0.44, 0.08, 7).translate(0, 0.02, 0), 0x3b4a33]]
  for (const [height, lean, turn, color] of [
    [0.95, 0.12, 0, 0x9be86a],
    [0.62, 0.5, 1.3, 0x6fc98a],
    [0.7, 0.42, 3.1, 0xb9f07c],
    [0.44, 0.7, 4.6, 0x58b487],
  ]) {
    parts.push([
      cone(0.13, height, 4)
        .translate(0, height / 2, 0)
        .rotateZ(-lean)
        .rotateY(turn),
      color,
    ])
  }
  return merge(parts)
}

function buildGrainSilo() {
  const parts: Part[] = [
    [box(0.62, 0.42, 0.52).translate(0.52, 0.21, 0), 0x9c3b2c],
    [box(0.1, 0.24, 0.02).translate(0.52, 0.13, 0.265), 0xe0d3ae],
    [tube(0.04, 0.04, 0.8, 5).rotateZ(0.65).translate(0.27, 0.95, 0), 0x75695a],
  ]
  for (const side of [-1, 1]) {
    parts.push([
      box(0.68, 0.05, 0.35)
        .rotateX(side * 0.6)
        .translate(0.52, 0.5, side * 0.135),
      0x5e5a52,
    ])
  }
  for (const [x, z, height] of [
    [-0.12, -0.13, 1.25],
    [-0.36, 0.17, 0.95],
  ]) {
    parts.push(
      [tube(0.21, 0.21, height, 10).translate(x, height / 2, z), 0xb9b3a0],
      [tube(0.217, 0.217, 0.06, 10).translate(x, height * 0.62, z), 0x9a5a36],
      [cone(0.235, 0.18, 10).translate(x, height + 0.09, z), 0x7a3d2c]
    )
  }
  return merge(parts)
}

export const THEMED_GEOMETRY_BUILDERS: Record<ThemedDetailKind, () => THREE.BufferGeometry> = {
  sunkenHouse: buildSunkenHouse,
  shipwreck: buildShipwreck,
  charredPine: buildCharredPine,
  snowPine: buildSnowPine,
  mesaPillar: buildMesaPillar,
  glassShard: buildGlassShard,
  grainSilo: buildGrainSilo,
}

/** What makes each chunk theme recognisable. `count` is attempts-limited, per chunk. */
export interface ThemeScenery {
  /** Trees become this kind, mixing with ordinary ones towards the chunk's border. */
  trees?: 'charredPine' | 'snowPine'
  /** Height, 0 to 1, above which the trees change. */
  treesAbove?: number
  /** `on` is open water or the biomes the model belongs in; it thins out where they are scarce. */
  feature?: {
    kind: ThemedDetailKind
    count: number
    on: 'water' | readonly string[]
    scale: [number, number]
  }
}

export const THEME_SCENERY: Partial<Record<string, ThemeScenery>> = {
  'drowned-suburb': { feature: { kind: 'sunkenHouse', count: 34, on: 'water', scale: [0.75, 1] } },
  'sunken-shelf': { feature: { kind: 'shipwreck', count: 5, on: 'water', scale: [0.8, 1.15] } },
  'charred-pines': { trees: 'charredPine' },
  'long-winter-peaks': { trees: 'snowPine', treesAbove: 0.55 },
  'red-mesas': {
    feature: { kind: 'mesaPillar', count: 26, on: ['badlands', 'rock'], scale: [0.8, 1.9] },
  },
  'glass-crater': {
    feature: {
      kind: 'glassShard',
      count: 34,
      on: ['badlands', 'scrub', 'rock'],
      scale: [0.6, 1.3],
    },
  },
  'dust-farms': {
    feature: { kind: 'grainSilo', count: 9, on: ['grassland', 'scrub'], scale: [0.8, 1.05] },
  },
}
