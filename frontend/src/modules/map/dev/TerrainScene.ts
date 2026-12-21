import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  HAZARD_ZONES,
  biomeBytes,
  contaminationAt,
  elevationBytes,
  terrainAtlas,
  waterBytes,
  type TerrainPlace,
  type TerrainRoute,
} from './terrainFixture'
import { FALLOUT_DETAIL_KINDS, FALLOUT_GEOMETRY_BUILDERS } from './terrainFallout'
import { SETTLEMENT_DETAIL_KINDS, SETTLEMENT_GEOMETRY_BUILDERS } from './terrainSettlement'
import {
  STORY_DETAIL_KINDS,
  STORY_GEOMETRY_BUILDERS,
  mergePainted,
  paintGeometry,
} from './terrainStory'

const WORLD_SIZE = 100
const HALF = WORLD_SIZE / 2
const HEIGHT_SCALE = 18
const TUNNEL_LEVEL = 0.7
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

function buildTreeGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.075, 0.11, 0.52, 5).translate(0, 0.26, 0), 0x5a4632),
    paintGeometry(new THREE.ConeGeometry(0.46, 0.72, 6).translate(0, 0.68, 0), 0x2c472b),
    paintGeometry(new THREE.ConeGeometry(0.35, 0.62, 6).translate(0, 1.02, 0), 0x365435),
    paintGeometry(new THREE.ConeGeometry(0.24, 0.5, 6).translate(0, 1.32, 0), 0x456540),
  ])
}

function buildBushGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(
      new THREE.IcosahedronGeometry(0.4, 0).scale(1, 0.68, 1).translate(0, 0.23, 0),
      0x52623a
    ),
    paintGeometry(new THREE.IcosahedronGeometry(0.28, 0).translate(0.3, 0.16, 0.08), 0x445436),
  ])
}

function buildRockGeometry(): THREE.BufferGeometry {
  return paintGeometry(
    new THREE.DodecahedronGeometry(0.38, 0).scale(1, 0.72, 0.86).rotateY(0.35).translate(0, 0.2, 0),
    0x786f64
  )
}

function buildHouseGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.66, 0.44, 0.54).translate(0, 0.22, 0), 0xa18e73),
    paintGeometry(
      new THREE.ConeGeometry(0.52, 0.34, 4).rotateY(Math.PI / 4).translate(0, 0.61, 0),
      0x53463a
    ),
    paintGeometry(new THREE.BoxGeometry(0.14, 0.22, 0.03).translate(0, 0.11, 0.285), 0x3f3329),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.1, 0.03).translate(-0.2, 0.27, 0.285), 0xd8b87a),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.1, 0.03).translate(0.2, 0.27, 0.285), 0xd8b87a),
    paintGeometry(new THREE.BoxGeometry(0.03, 0.1, 0.12).translate(0.345, 0.27, 0), 0xd8b87a),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.28, 0.09).translate(0.16, 0.68, 0.05), 0x6b5e52),
  ])
}

function buildTowerGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.62, 0.62, 0.62).translate(0, 0.31, 0), 0x7a7061),
    paintGeometry(new THREE.BoxGeometry(0.42, 0.36, 0.42).translate(0, 0.8, 0), 0x6d6254),
    paintGeometry(
      new THREE.CylinderGeometry(0.09, 0.13, 0.95, 6).translate(0.22, 0.95, -0.12),
      0x4a443d
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.23, 0.23, 0.45, 8).translate(-0.27, 0.225, 0.18),
      0x5d584f
    ),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.14, 0.02).translate(0, 0.44, 0.315), 0xd8b87a),
  ])
}

function buildBunkerGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(1.0, 0.26, 0.74).translate(0, 0.13, 0), 0x8a8a80),
    paintGeometry(new THREE.BoxGeometry(0.62, 0.24, 0.5).translate(0, 0.38, 0), 0x74756d),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.2, 0.04).translate(0, 0.25, 0.38), 0x424a48),
    paintGeometry(
      new THREE.CylinderGeometry(0.02, 0.02, 0.5, 4).translate(-0.34, 0.5, -0.2),
      0x5c5c58
    ),
  ])
}

function buildShackGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.46, 0.3, 0.38).translate(0, 0.15, 0), 0x9b896c),
    paintGeometry(new THREE.BoxGeometry(0.56, 0.07, 0.48).translate(0, 0.33, 0), 0x574a3c),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.18, 0.03).translate(0, 0.09, 0.2), 0x3f3329),
    paintGeometry(new THREE.BoxGeometry(0.08, 0.06, 0.02).translate(0.14, 0.2, 0.2), 0xd0aa6a),
  ])
}

function buildWaterTowerGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(-0.18, 0.275, -0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(0.18, 0.275, -0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(-0.18, 0.275, 0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(0.18, 0.275, 0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.28, -0.18), 0x554c41),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.28, 0.18), 0x554c41),
    paintGeometry(new THREE.CylinderGeometry(0.28, 0.28, 0.42, 8).translate(0, 0.76, 0), 0x8a8174),
    paintGeometry(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 8).translate(0, 0.6, 0), 0x5c5449),
    paintGeometry(new THREE.ConeGeometry(0.33, 0.18, 8).translate(0, 1.06, 0), 0x55493d),
  ])
}

function buildWarehouseGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(1.1, 0.48, 0.62).translate(0, 0.24, 0), 0x8d8170),
    paintGeometry(new THREE.BoxGeometry(1.16, 0.08, 0.68).translate(0, 0.52, 0), 0x5c5044),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.28, 0.03).translate(0.26, 0.14, 0.32), 0x433a30),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.1, 0.03).translate(-0.24, 0.32, 0.32), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.1, 0.03).translate(-0.04, 0.32, 0.32), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.46, 0.04, 0.12).translate(0.22, 0.02, 0.4), 0x6e6559),
  ])
}

function buildChimneyGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.13, 0.18, 1.15, 7).translate(0, 0.58, 0), 0x7f6f61),
    paintGeometry(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 7).translate(0, 0.95, 0), 0x5c5044),
    paintGeometry(new THREE.CylinderGeometry(0.15, 0.15, 0.07, 7).translate(0, 1.16, 0), 0x3e3832),
  ])
}

function buildTankGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.26, 0.26, 0.5, 8).translate(0, 0.28, 0), 0x8a6f58),
    paintGeometry(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 8).translate(0, 0.55, 0), 0x5a4b3e),
    paintGeometry(
      new THREE.CylinderGeometry(0.04, 0.04, 0.16, 5).rotateZ(0.6).translate(0.31, 0.48, 0),
      0x4d443a
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.06, 0.06, 0.44, 6).translate(-0.24, 0.25, 0.18),
      0x6f5a46
    ),
  ])
}

function buildMastGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(
      new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(-0.14, 0.49, -0.14),
      0x6d675d
    ),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(0.14, 0.49, -0.14), 0x6d675d),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(-0.14, 0.49, 0.14), 0x6d675d),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(0.14, 0.49, 0.14), 0x6d675d),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.035, 0.035).translate(0, 0.34, 0), 0x5f5a51),
    paintGeometry(new THREE.BoxGeometry(0.24, 0.035, 0.035).translate(0, 0.64, 0), 0x5f5a51),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.035, 0.035).translate(0, 0.88, 0), 0x5f5a51),
    paintGeometry(
      new THREE.CylinderGeometry(0.018, 0.018, 0.42, 4).translate(0, 1.18, 0),
      0x8c877c
    ),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.09, 0.09).translate(0, 1.42, 0), 0x8a3f31),
    paintGeometry(new THREE.BoxGeometry(0.24, 0.17, 0.22).translate(0.27, 0.085, 0), 0x8b8172),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.1, 0.02).translate(0.27, 0.1, 0.12), 0xd0aa6a),
  ])
}

function buildRuinGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.9, 0.08, 0.72).translate(0, 0.04, 0), 0x777268),
    paintGeometry(new THREE.BoxGeometry(0.78, 0.36, 0.09).translate(0, 0.22, -0.3), 0x8f8678),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.28, 0.5).translate(-0.37, 0.18, 0), 0x81786c),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.18, 0.34).translate(0.37, 0.13, 0.12), 0x8a8175),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.18, 0).scale(1, 0.6, 1).translate(0.15, 0.08, 0.18),
      0x6c665d
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.025, 0.025, 0.5, 4).rotateZ(1.2).translate(-0.1, 0.2, 0.15),
      0x5a4d40
    ),
  ])
}

function buildWreckGeometry(): THREE.BufferGeometry {
  const wheel = () => new THREE.CylinderGeometry(0.08, 0.08, 0.06, 8).rotateX(Math.PI / 2)
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.68, 0.16, 0.34).translate(0, 0.14, 0), 0x6a5040),
    paintGeometry(new THREE.BoxGeometry(0.3, 0.16, 0.3).translate(-0.06, 0.29, 0), 0x57483d),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.08, 0.36).translate(0.28, 0.1, 0), 0x4f4036),
    paintGeometry(wheel().translate(-0.22, 0.08, 0.17), 0x242220),
    paintGeometry(wheel().translate(0.22, 0.08, 0.17), 0x242220),
    paintGeometry(wheel().translate(-0.22, 0.08, -0.17), 0x242220),
    paintGeometry(wheel().translate(0.22, 0.08, -0.17), 0x242220),
  ])
}

function buildVaultDoorGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.34, 0.72, 0.32).translate(-0.55, 0.36, 0), 0x9a9488),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.72, 0.32).translate(0.55, 0.36, 0), 0x9a9488),
    paintGeometry(new THREE.BoxGeometry(1.44, 0.26, 0.38).translate(0, 0.78, 0), 0xa8a194),
    paintGeometry(new THREE.BoxGeometry(1.56, 0.1, 0.46).translate(0, 0.96, 0), 0x8b857a),
    paintGeometry(new THREE.BoxGeometry(0.76, 0.68, 0.08).translate(0, 0.38, -0.06), 0x4e4b46),
    paintGeometry(
      new THREE.CylinderGeometry(0.28, 0.28, 0.1, 12).rotateX(Math.PI / 2).translate(0, 0.38, 0.03),
      0x6f6b62
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.1, 0.1, 0.13, 8).rotateX(Math.PI / 2).translate(0, 0.38, 0.08),
      0x8a857a
    ),
    paintGeometry(new THREE.BoxGeometry(0.46, 0.045, 0.05).translate(0, 0.38, 0.09), 0x4a4741),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.46, 0.05).translate(0, 0.38, 0.09), 0x4a4741),
    paintGeometry(new THREE.BoxGeometry(0.62, 0.06, 0.62).translate(0, 0.03, 0.36), 0x8e887d),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.2, 0.03).translate(0, 0.67, 0.4), 0xc9a43c),
  ])
}

function buildStashGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.28, 0.2, 0.22).translate(0, 0.1, 0), 0x6f5a40),
    paintGeometry(new THREE.BoxGeometry(0.3, 0.04, 0.24).translate(0, 0.22, 0), 0x504233),
    paintGeometry(new THREE.BoxGeometry(0.04, 0.21, 0.23).translate(-0.06, 0.11, 0), 0x3c3228),
    paintGeometry(
      new THREE.CylinderGeometry(0.06, 0.06, 0.2, 6).translate(0.2, 0.1, 0.08),
      0x5b5348
    ),
  ])
}

function buildDeadTreeGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.04, 0.085, 0.72, 5).translate(0, 0.36, 0), 0x5b4f42),
    paintGeometry(
      new THREE.CylinderGeometry(0.02, 0.035, 0.42, 4).rotateZ(-0.7).translate(-0.16, 0.62, 0),
      0x51463b
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.02, 0.035, 0.36, 4).rotateZ(0.8).translate(0.14, 0.78, 0.02),
      0x4c4137
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.015, 0.03, 0.3, 4)
        .rotateX(0.7)
        .rotateZ(0.2)
        .translate(0.03, 0.62, -0.12),
      0x4c4137
    ),
  ])
}

function buildFenceGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.07, 0.42, 0.07).translate(-0.26, 0.21, 0), 0x5a4b3a),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.42, 0.07).translate(0.26, 0.21, 0), 0x5a4b3a),
    paintGeometry(new THREE.BoxGeometry(0.52, 0.045, 0.035).translate(0, 0.3, 0), 0x665442),
    paintGeometry(new THREE.BoxGeometry(0.52, 0.045, 0.035).translate(0, 0.17, 0), 0x665442),
  ])
}

function buildServiceStationGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(1.1, 0.06, 0.7).translate(0, 0.03, 0), 0x6d675c),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(-0.45, 0.32, -0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(0.45, 0.32, -0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(-0.45, 0.32, 0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(0.45, 0.32, 0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(1.16, 0.09, 0.76).translate(0, 0.64, 0), 0x8d8474),
    paintGeometry(new THREE.BoxGeometry(1.0, 0.12, 0.03).translate(0, 0.72, 0.39), 0xa88955),
    paintGeometry(new THREE.BoxGeometry(0.42, 0.34, 0.36).translate(-0.27, 0.2, -0.14), 0x8d8170),
    paintGeometry(new THREE.BoxGeometry(0.11, 0.1, 0.03).translate(-0.27, 0.22, 0.05), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.22, 0.14).translate(0.16, 0.2, 0.12), 0x9b4a3b),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.22, 0.14).translate(-0.08, 0.2, 0.12), 0x9b4a3b),
  ])
}

function buildHighwaySignGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(
      new THREE.CylinderGeometry(0.025, 0.025, 0.7, 4).translate(-0.24, 0.35, 0),
      0x5c5952
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.025, 0.025, 0.7, 4).translate(0.24, 0.35, 0),
      0x5c5952
    ),
    paintGeometry(new THREE.BoxGeometry(0.7, 0.34, 0.05).translate(0, 0.72, 0), 0x8e9a8a),
    paintGeometry(new THREE.BoxGeometry(0.45, 0.1, 0.04).translate(0, 0.43, 0), 0xb8ad8d),
    paintGeometry(new THREE.BoxGeometry(0.08, 0.16, 0.055).translate(0.1, 0.72, 0.005), 0xd5c9a4),
  ])
}

function buildPylonGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(-0.17, 0.75, -0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(0.17, 0.75, -0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(-0.17, 0.75, 0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(0.17, 0.75, 0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.45, -0.17), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.45, 0.17), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.04, 0.04, 0.38).translate(-0.17, 0.9, 0), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.04, 0.04, 0.38).translate(0.17, 0.9, 0), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.82, 0.05, 0.05).translate(0, 1.18, 0), 0x545550),
    paintGeometry(new THREE.BoxGeometry(0.64, 0.045, 0.045).translate(0, 1.0, 0), 0x545550),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(-0.4, 1.24, 0),
      0x8a8f8c
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(0.4, 1.24, 0),
      0x8a8f8c
    ),
    paintGeometry(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 4).translate(0, 1.62, 0), 0x6a6c67),
  ])
}

function buildCheckpointGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.34, 0.44, 0.34).translate(-0.44, 0.22, 0), 0x8e8677),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.12, 0.03).translate(-0.44, 0.25, 0.18), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.52, 0.07).translate(-0.12, 0.26, 0), 0x56514b),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.52, 0.07).translate(0.62, 0.26, 0), 0x56514b),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.07, 0.07).translate(0.01, 0.43, 0), 0xb9a44f),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.07, 0.07).translate(0.27, 0.43, 0), 0x3a352f),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.07, 0.07).translate(0.53, 0.43, 0), 0xb9a44f),
    paintGeometry(new THREE.BoxGeometry(0.45, 0.2, 0.18).translate(0.22, 0.1, 0.34), 0x7b7468),
  ])
}

export interface DetailItem {
  x: number
  y: number
  rotation: number
  scale: number
  shade: number
}

const DETAIL_KINDS = [
  'tree',
  'bush',
  'rock',
  'house',
  'tower',
  'bunker',
  'shack',
  'watertower',
  'warehouse',
  'chimney',
  'tank',
  'mast',
  'ruin',
  'wreck',
  'vaultdoor',
  'stash',
  'deadTree',
  'fence',
  'serviceStation',
  'highwaySign',
  'pylon',
  'checkpoint',
  ...STORY_DETAIL_KINDS,
  ...SETTLEMENT_DETAIL_KINDS,
  ...FALLOUT_DETAIL_KINDS,
] as const

type DetailKind = (typeof DETAIL_KINDS)[number]

export interface DetailFootprint {
  halfWidth: number
  halfDepth: number
}

/** Conservative rotated footprints (local x = width, local z = depth) before instance scale. */
export const DETAIL_FOOTPRINTS: Partial<Record<DetailKind, DetailFootprint>> = {
  house: { halfWidth: 0.42, halfDepth: 0.38 },
  shack: { halfWidth: 0.32, halfDepth: 0.28 },
  watertower: { halfWidth: 0.37, halfDepth: 0.37 },
  warehouse: { halfWidth: 0.62, halfDepth: 0.48 },
  chimney: { halfWidth: 0.2, halfDepth: 0.2 },
  tank: { halfWidth: 0.46, halfDepth: 0.34 },
  mast: { halfWidth: 0.42, halfDepth: 0.26 },
  tower: { halfWidth: 0.55, halfDepth: 0.42 },
  ruin: { halfWidth: 0.52, halfDepth: 0.44 },
  wreck: { halfWidth: 0.38, halfDepth: 0.2 },
  fence: { halfWidth: 0.3, halfDepth: 0.08 },
  stash: { halfWidth: 0.25, halfDepth: 0.2 },
  diner: { halfWidth: 1.25, halfDepth: 0.78 },
  billboard: { halfWidth: 0.82, halfDepth: 0.16 },
  bubbleCar: { halfWidth: 0.64, halfDepth: 0.38 },
  suburbBlock: { halfWidth: 1.56, halfDepth: 1.15 },
  serviceStation: { halfWidth: 0.62, halfDepth: 0.42 },
  pylon: { halfWidth: 0.42, halfDepth: 0.22 },
  scrapWall: { halfWidth: 0.52, halfDepth: 0.2 },
  brahminPen: { halfWidth: 0.58, halfDepth: 0.42 },
  farmPlot: { halfWidth: 0.72, halfDepth: 0.55 },
  salvageYard: { halfWidth: 0.84, halfDepth: 0.67 },
  freightDepot: { halfWidth: 1.0, halfDepth: 0.62 },
  ashPile: { halfWidth: 0.48, halfDepth: 0.4 },
  toxicPool: { halfWidth: 0.62, halfDepth: 0.42 },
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
export function buildRiverFootprintCorridors(): RouteFootprintCorridor[] {
  return buildRiverSegments().map((segment) => ({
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

function buildRiverSegments(): RiverSegment[] {
  const segments: RiverSegment[] = []
  for (const river of terrainAtlas.rivers) {
    const half = Math.max(0.16, river.width * 1.25) / 2 + 0.08
    for (let index = 1; index < river.points.length; index++) {
      const a = river.points[index - 1]
      const b = river.points[index]
      segments.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], half })
    }
  }
  return segments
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
  private revealClearAll = false
  private fogVisible = true
  private terrainMaterial: THREE.MeshStandardMaterial | null = null
  private contoursEnabled = false
  private waterTimeUniform: { value: number } | null = null
  private readonly detailGroup = new THREE.Group()
  private readonly roadClassGroups = new Map<string, THREE.Group>()
  private regionLineMaterial: THREE.MeshBasicMaterial | null = null
  private detailSpecs: DetailSpec[] = []
  private readonly startTime = performance.now()
  private previewMesh: THREE.Mesh | null = null
  private raidGroup: THREE.Group | null = null
  private animationFrame = 0
  private pointerInside = false
  private hoverDirty = false
  private disposed = false
  private lastReportedDistance = -1
  private readonly regionPolygons: TerrainAtlasRegionPolygon[]
  private readonly riverSegments = buildRiverSegments()

  constructor(container: HTMLElement, callbacks: TerrainSceneCallbacks = {}) {
    this.container = container
    this.callbacks = callbacks
    this.regionPolygons = terrainAtlas.regions.map((region) => ({
      id: region.id,
      polygon: region.polygon,
    }))
    this.scene.background = new THREE.Color(COLORS.background)
    this.scene.fog = new THREE.Fog(COLORS.background, 210, 360)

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

    this.buildDetailScatter()
    this.scene.add(this.detailGroup)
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
      ash: new THREE.Color(COLORS.ash),
      scorch: new THREE.Color(COLORS.scorch),
      glass: new THREE.Color(COLORS.glass),
      biomes: Object.fromEntries(
        Object.entries(BIOME_HEX).map(([name, value]) => [name, new THREE.Color(value)])
      ) as Record<string, THREE.Color>,
    }
    const blastZones = HAZARD_ZONES.filter((zone) => zone.kind === 'blast')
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
        const hashNoise = hash - Math.floor(hash)
        const variation = 0.9 + hashNoise * 0.2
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
        const mapX = (ix / (width - 1)) * 100
        const mapY = (iy / (height - 1)) * 100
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
    const contoursConstant = this.contoursEnabled ? '1.0' : '0.0'
    material.onBeforeCompile = (shader) => {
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
    const depths = new Float32Array(count)
    const contamination = new Float32Array(count)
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
        depths[index] = clamp((level - ground) / 0.17, 0, 1)
        contamination[index] = contaminationAt((ix / (width - 1)) * 100, (iy / (height - 1)) * 100)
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
    geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1))
    geometry.setAttribute('aContamination', new THREE.BufferAttribute(contamination, 1))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    geometry.computeVertexNormals()
    const timeUniform = { value: 0 }
    this.waterTimeUniform = timeUniform
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: timeUniform,
        uShallow: { value: new THREE.Color(COLORS.waterShallow) },
        uDeep: { value: new THREE.Color(COLORS.waterDeep) },
        uSunDir: { value: new THREE.Vector3(-0.74, 0.58, 0.48).normalize() },
        uSky: { value: new THREE.Color(COLORS.sky) },
      },
      vertexShader: /* glsl */ `
        attribute float aDepth;
        attribute float aContamination;
        varying vec3 vWaterWorld;
        varying vec3 vWaterNormal;
        varying float vWaterDepth;
        varying float vWaterContamination;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWaterWorld = world.xyz;
          vWaterNormal = normalize(mat3(modelMatrix) * normal);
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
          gl_FragColor = vec4(color, alpha);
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
    const bankPositions: number[] = []
    const bankIndices: number[] = []
    const waterPositions: number[] = []
    const waterIndices: number[] = []
    for (const river of terrainAtlas.rivers) {
      const width = Math.max(0.16, river.width * 1.25)
      appendRibbon(bankPositions, bankIndices, river.points, width + 0.32, 0.045, (x, y) =>
        this.surfaceAtMap(x, y)
      )
      appendRibbon(waterPositions, waterIndices, river.points, width, 0.115, (x, y) =>
        this.surfaceAtMap(x, y)
      )
    }
    const group = new THREE.Group()
    group.name = 'rivers'
    const bank = meshFromRibbons(bankPositions, bankIndices, 0x4d4d3a, 0.95)
    bank.receiveShadow = true
    group.add(bank)
    const clean = new THREE.Color(COLORS.river)
    const toxic = new THREE.Color(0x4e8a62)
    const riverColors = new Float32Array(waterPositions.length)
    for (let index = 0; index < waterPositions.length; index += 3) {
      const mapX = waterPositions[index] + HALF
      const mapY = waterPositions[index + 2] + HALF
      const toxicMix = smoothstep(0.08, 0.42, contaminationAt(mapX, mapY))
      const color = clean.clone().lerp(toxic, toxicMix * 0.9)
      riverColors[index] = color.r
      riverColors[index + 1] = color.g
      riverColors[index + 2] = color.b
    }
    const waterGeometry = new THREE.BufferGeometry()
    waterGeometry.setAttribute('position', new THREE.Float32BufferAttribute(waterPositions, 3))
    waterGeometry.setAttribute('color', new THREE.BufferAttribute(riverColors, 3))
    waterGeometry.setIndex(waterIndices)
    waterGeometry.computeVertexNormals()
    const water = new THREE.Mesh(
      waterGeometry,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.28,
        metalness: 0.04,
        side: THREE.DoubleSide,
      })
    )
    water.receiveShadow = true
    group.add(water)
    return group
  }

  private isCrossingAt(x: number, y: number): boolean {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
    const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
    if (waterBytes[iy * width + ix] > 0) return true
    for (const segment of this.riverSegments) {
      const dx = segment.bx - segment.ax
      const dy = segment.by - segment.ay
      const lengthSquared = dx * dx + dy * dy
      if (lengthSquared <= 0) continue
      const t = clamp(((x - segment.ax) * dx + (y - segment.ay) * dy) / lengthSquared, 0, 1)
      const px = segment.ax + dx * t
      const py = segment.ay + dy * t
      const r = segment.half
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
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const bridgeFlags = dense.map(([x, y]) => this.isCrossingAt(x, y))
    const tunnelFlags = dense.map(([x, y], index) => {
      if (bridgeFlags[index]) return false
      const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
      return elevationBytes[iy * width + ix] / 255 >= TUNNEL_LEVEL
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
      const [worldX, worldZ] = mapToWorld(portal.x, portal.y)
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
      const [worldX, worldZ] = mapToWorld(x, y)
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
      const [worldX, worldZ] = mapToWorld(x, y)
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
      const [worldX, worldZ] = mapToWorld(x, y)
      const prev = points[Math.max(0, index - 1)]
      const next = points[Math.min(points.length - 1, index + 1)]
      const yaw = Math.atan2(next[0] - prev[0], next[1] - prev[1])
      const surface = heights ? heights[index] : this.surfaceAtMap(x, y)
      const position = new THREE.Vector3(worldX, surface + yOffset, worldZ)
      const rotation = new THREE.Quaternion().setFromAxisAngle(up, yaw)
      target.push(new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(1, 1, 1)))
    }
  }

  private buildRoadsGroup(): THREE.Group {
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
      const dense = densify(road.points, 0.28)
      for (const piece of this.routePieces(dense, road)) {
        if (piece.kind === 'tunnel') {
          if (!trail) this.collectTunnelPortals(piece.points, buffers.portals)
          continue
        }
        if (piece.kind === 'land') {
          appendRibbon(
            buffers.casingPositions,
            buffers.casingIndices,
            piece.points,
            style.casingWidth,
            style.casingLift,
            surface,
            false,
            0,
            undefined,
            true,
            style.casingWidth
          )
          appendRibbon(
            buffers.topPositions,
            buffers.topIndices,
            piece.points,
            style.topWidth,
            style.topLift,
            surface,
            false,
            0,
            undefined,
            true,
            style.casingWidth
          )
          if (style.centerWidth && style.centerColor !== undefined) {
            appendRibbon(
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
      const ix = clamp(Math.floor((junction.x / 100) * gridWidth), 0, gridWidth - 1)
      const iy = clamp(Math.floor((junction.y / 100) * gridHeight), 0, gridHeight - 1)
      const cell = iy * gridWidth + ix
      if (waterBytes[cell] > 0 || elevationBytes[cell] / 255 >= TUNNEL_LEVEL) {
        continue
      }
      let buffers = junctionBuffers.get(roadClass)
      if (!buffers) {
        buffers = { positions: [], indices: [] }
        junctionBuffers.set(roadClass, buffers)
      }
      const radius = style.casingWidth * 0.7
      const lift = 0.145
      const base = buffers.positions.length / 3
      const [worldX, worldZ] = mapToWorld(junction.x, junction.y)
      buffers.positions.push(worldX, this.surfaceAtMap(junction.x, junction.y) + lift, worldZ)
      const segments = 10
      for (let step = 0; step < segments; step++) {
        const angle = (step / segments) * Math.PI * 2
        const px = clamp(junction.x + Math.cos(angle) * radius, 0, 100)
        const py = clamp(junction.y + Math.sin(angle) * radius, 0, 100)
        const [pxWorld, pyWorld] = mapToWorld(px, py)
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
    this.regionLineMaterial = material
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

  private cellSlope(ix: number, iy: number, width: number, height: number): number {
    const left = elevationBytes[iy * width + Math.max(0, ix - 1)] / 255
    const right = elevationBytes[iy * width + Math.min(width - 1, ix + 1)] / 255
    const up = elevationBytes[Math.max(0, iy - 1) * width + ix] / 255
    const down = elevationBytes[Math.min(height - 1, iy + 1) * width + ix] / 255
    return Math.hypot(((right - left) * width) / 200, ((down - up) * height) / 200)
  }

  private buildDetailScatter(): void {
    const width = terrainAtlas.width
    const height = terrainAtlas.height
    const count = width * height
    const rng = seededRandom(`${terrainAtlas.seed}:detail-v1`)
    const tau = Math.PI * 2
    const buckets: Record<DetailKind, DetailItem[]> = {
      tree: [],
      bush: [],
      rock: [],
      house: [],
      tower: [],
      bunker: [],
      shack: [],
      watertower: [],
      warehouse: [],
      chimney: [],
      tank: [],
      mast: [],
      ruin: [],
      wreck: [],
      vaultdoor: [],
      stash: [],
      deadTree: [],
      fence: [],
      serviceStation: [],
      highwaySign: [],
      pylon: [],
      checkpoint: [],
      diner: [],
      billboard: [],
      bubbleCar: [],
      suburbBlock: [],
      scrapWall: [],
      brahminPen: [],
      farmPlot: [],
      salvageYard: [],
      freightDepot: [],
      ashPile: [],
      toxicPool: [],
    }
    const roadMask = new Uint8Array(count)
    const placeMask = new Uint8Array(count)
    const markDisk = (mask: Uint8Array, x: number, y: number, mapRadius: number) => {
      const cx = clamp(Math.floor((x / 100) * width), 0, width - 1)
      const cy = clamp(Math.floor((y / 100) * height), 0, height - 1)
      const cells = Math.max(1, Math.ceil((mapRadius / 100) * width))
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
      const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
      const index = iy * width + ix
      if (waterBytes[index] > 0) return false
      if (avoidRoads && roadMask[index]) return false
      return this.cellSlope(ix, iy, width, height) <= maxSlope
    }

    const biomes = terrainAtlas.biomes
    for (let iy = 0; iy < height; iy++) {
      for (let ix = 0; ix < width; ix++) {
        const index = iy * width + ix
        if (waterBytes[index] > 0 || roadMask[index]) continue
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
        const x = ((ix + 0.5 + jitterX) / width) * 100
        const y = ((iy + 0.5 + jitterY) / height) * 100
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
    const riverCorridors = buildRiverFootprintCorridors()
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
          if (x < 1 || x > 99 || y < 1 || y > 99) continue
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
          if (x < 1 || x > 99 || y < 1 || y > 99) continue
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
          buckets.vaultdoor.push({
            x: place.x,
            y: place.y,
            rotation: rng() * tau,
            scale: place.home ? 1.18 : 0.95 + rng() * 0.16,
            shade: rng(),
          })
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
      if (x < 1 || x > 99 || y < 1 || y > 99) return false
      if (!terrainValid(x, y, maxSlope, false)) return false
      const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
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
        if (x < 1 || x > 99 || y < 1 || y > 99) continue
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
      if (x < 2 || x > 98 || y < 2 || y > 98) return false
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
      kind: 'billboard' | 'bubbleCar' | 'serviceStation' | 'pylon',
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
      if (x < 2 || x > 98 || y < 2 || y > 98) return false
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
            260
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
      placeNearPlace(place, 'salvageYard', 0.92, 1.08, 2.6, 4.2, 0.24, 2.3, 55)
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
      placeNearPlace(place, 'freightDepot', 0.9, 1.06, 3.0, 4.9, 0.22, 2.8, 70)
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
        const radii = [2.35, 2.75, 3.15, 3.55, 3.95, 4.35, 4.75]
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
      if (x < 2 || x > 98 || y < 2 || y > 98) return false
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
    for (const zone of HAZARD_ZONES) {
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
      if (x < 2 || x > 98 || y < 2 || y > 98) return false
      if (!terrainValid(x, y, 0.28, false)) return false
      const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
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
    for (const zone of HAZARD_ZONES) {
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
    for (const kind of ['tree', 'bush', 'rock', 'deadTree'] as const) {
      buckets[kind] = buckets[kind].filter(outsideAllFootprints)
    }

    const geometries: Record<DetailKind, THREE.BufferGeometry> = {
      tree: buildTreeGeometry(),
      bush: buildBushGeometry(),
      rock: buildRockGeometry(),
      house: buildHouseGeometry(),
      tower: buildTowerGeometry(),
      bunker: buildBunkerGeometry(),
      shack: buildShackGeometry(),
      watertower: buildWaterTowerGeometry(),
      warehouse: buildWarehouseGeometry(),
      chimney: buildChimneyGeometry(),
      tank: buildTankGeometry(),
      mast: buildMastGeometry(),
      ruin: buildRuinGeometry(),
      wreck: buildWreckGeometry(),
      vaultdoor: buildVaultDoorGeometry(),
      stash: buildStashGeometry(),
      deadTree: buildDeadTreeGeometry(),
      fence: buildFenceGeometry(),
      serviceStation: buildServiceStationGeometry(),
      highwaySign: buildHighwaySignGeometry(),
      pylon: buildPylonGeometry(),
      checkpoint: buildCheckpointGeometry(),
      diner: STORY_GEOMETRY_BUILDERS.diner(),
      billboard: STORY_GEOMETRY_BUILDERS.billboard(),
      bubbleCar: STORY_GEOMETRY_BUILDERS.bubbleCar(),
      suburbBlock: STORY_GEOMETRY_BUILDERS.suburbBlock(),
      scrapWall: SETTLEMENT_GEOMETRY_BUILDERS.scrapWall(),
      brahminPen: SETTLEMENT_GEOMETRY_BUILDERS.brahminPen(),
      farmPlot: SETTLEMENT_GEOMETRY_BUILDERS.farmPlot(),
      salvageYard: SETTLEMENT_GEOMETRY_BUILDERS.salvageYard(),
      freightDepot: SETTLEMENT_GEOMETRY_BUILDERS.freightDepot(),
      ashPile: FALLOUT_GEOMETRY_BUILDERS.ashPile(),
      toxicPool: FALLOUT_GEOMETRY_BUILDERS.toxicPool(),
    }
    const white = new THREE.Color(0xffffff)
    for (const kind of DETAIL_KINDS) {
      const items = buckets[kind]
      if (items.length === 0) continue
      const storyKind = kind === 'diner' || kind === 'billboard' || kind === 'bubbleCar'
      const freightKind = kind === 'salvageYard' || kind === 'freightDepot'
      const toxicKind = kind === 'toxicPool'
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: toxicKind
          ? 0.34
          : storyKind
            ? 0.72
            : freightKind
              ? 0.78
              : kind === 'rock' || kind === 'ruin'
                ? 0.98
                : 0.9,
        metalness: toxicKind ? 0.05 : storyKind ? 0.12 : freightKind ? 0.1 : 0.02,
        emissive: toxicKind ? new THREE.Color(0x27421d) : new THREE.Color(0x000000),
        emissiveIntensity: toxicKind ? 0.42 : 0,
      })
      const mesh = new THREE.InstancedMesh(geometries[kind], material, items.length)
      mesh.name = `detail-${kind}`
      mesh.frustumCulled = false
      mesh.castShadow = kind !== 'bush' && kind !== 'rock' && kind !== 'stash'
      mesh.receiveShadow = true
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.setColorAt(0, white)
      this.detailGroup.add(mesh)
      this.detailSpecs.push({ kind, mesh, items })
    }
  }

  private updateDetailVisibility(): void {
    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const rotation = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0)
    const color = new THREE.Color()
    for (const spec of this.detailSpecs) {
      let visibleCount = 0
      for (const item of spec.items) {
        if (!this.isRevealedAt(item.x, item.y)) continue
        const [worldX, worldZ] = mapToWorld(item.x, item.y)
        position.set(worldX, this.surfaceAtMap(item.x, item.y) - 0.02, worldZ)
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
    this.revealClearAll = Boolean(state.clearAll)
    this.updateDetailVisibility()
  }

  private isRevealedAt(x: number, y: number): boolean {
    if (this.revealClearAll || !this.fogVisible) return true
    if (!this.revealData || this.revealSize <= 0) return false
    const ix = clamp(Math.floor((x / 100) * this.revealSize), 0, this.revealSize - 1)
    const iy = clamp(Math.floor((y / 100) * this.revealSize), 0, this.revealSize - 1)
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
        appendRibbon(positions, indices, run, 0.44, 0.24, surface, false, 0, undefined, true, 0.44)
      }
      run = []
    }
    for (const [x, y] of dense) {
      const ix = clamp(Math.floor((x / 100) * width), 0, width - 1)
      const iy = clamp(Math.floor((y / 100) * height), 0, height - 1)
      if (elevationBytes[iy * width + ix] / 255 >= TUNNEL_LEVEL) flush()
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
      this.camera.position.set(0, 148, 46)
      this.controls.target.set(0, 3, 0)
    } else {
      this.camera.position.set(90, 90, 108)
      this.controls.target.set(0, 3.5, 0)
    }
    this.camera.lookAt(this.controls.target)
    this.controls.update()
    this.reportCameraDistance()
  }

  focusOn(x: number, y: number): void {
    const targetX = clamp(x, 2, 98)
    const targetY = clamp(y, 2, 98)
    const [worldX, worldZ] = mapToWorld(targetX, targetY)
    const target = new THREE.Vector3(worldX, this.surfaceAtMap(targetX, targetY) + 1.2, worldZ)
    const offset = this.camera.position.clone().sub(this.controls.target)
    const distance = clamp(offset.length() * 0.5, 40, 66)
    offset.setLength(distance)
    this.controls.target.copy(target)
    this.camera.position.copy(target).add(offset)
    this.camera.lookAt(target)
    this.controls.update()
    this.reportCameraDistance()
  }

  private reportCameraDistance(): void {
    const distance = this.camera.position.distanceTo(this.controls.target)
    if (Math.abs(distance - this.lastReportedDistance) < 0.5) return
    this.lastReportedDistance = distance
    this.callbacks.onCameraDistance?.(distance)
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
    this.callbacks.onProject?.('__frame_end__', 0, 0, false)
  }

  private animate = (): void => {
    if (this.disposed) return
    this.animationFrame = requestAnimationFrame(this.animate)
    if (this.waterTimeUniform) {
      this.waterTimeUniform.value = (performance.now() - this.startTime) / 1000
    }
    this.controls.update()
    const target = this.controls.target
    target.x = clamp(target.x, -46, 46)
    target.y = clamp(target.y, 0, 14)
    target.z = clamp(target.z, -46, 46)
    this.updateHover()
    this.reportCameraDistance()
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
  lateralOffset = 0,
  overrideHeights?: readonly number[],
  drapeEdges = false,
  referenceWidth?: number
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
  const half = width / 2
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
    const leftOffset = lateralOffset - half
    const rightOffset = lateralOffset + half
    const [worldX, worldZ] = mapToWorld(x, y)
    let leftY: number
    let rightY: number
    if (drapeEdges && !overrideHeights) {
      const refHalf = Math.max(half, (referenceWidth ?? width) / 2)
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
  detailGroup: THREE.Group
  detailSpecs: DetailSpec[]
  riverSegments: RiverSegment[]
  regionPolygons: TerrainAtlasRegionPolygon[]
  buildDetailScatter: () => void
  routePieces(dense: [number, number][], route: TerrainRoute): RoutePiece[]
}

function createDetailScatterHost(): DetailScatterHost {
  const host: DetailScatterHost = Object.create(TerrainScene.prototype)
  host.detailGroup = new THREE.Group()
  host.detailSpecs = []
  host.riverSegments = buildRiverSegments()
  host.regionPolygons = terrainAtlas.regions.map((region) => ({
    id: region.id,
    polygon: region.polygon,
  }))
  return host
}

/** Deterministic scatter snapshot for placement regression tests (no WebGL context). */
export function collectDetailScatterData(): Record<string, DetailItem[]> {
  const host = createDetailScatterHost()
  host.buildDetailScatter()
  return Object.fromEntries(host.detailSpecs.map((spec) => [spec.kind, spec.items]))
}

/** Corridor + actual bridge/tunnel portal zones used by the seeded scatter. */
export function buildDetailRouteFootprintData(): {
  corridors: RouteFootprintCorridor[]
  zones: RouteFootprintZone[]
} {
  const host = createDetailScatterHost()
  const transport = buildRouteFootprintCorridors(
    terrainAtlas.roads,
    terrainAtlas.rails,
    (dense, route) => host.routePieces(dense, route)
  )
  return {
    corridors: [...transport.corridors, ...buildRiverFootprintCorridors()],
    zones: transport.zones,
  }
}
