import * as sites from './landmarks'
import type * as THREE from 'three'
import { FALLOUT_DETAIL_KINDS, FALLOUT_GEOMETRY_BUILDERS } from './fallout'
import { PRIMITIVE_DETAIL_KINDS, PRIMITIVE_GEOMETRY_BUILDERS } from './primitives'
import { SETTLEMENT_DETAIL_KINDS, SETTLEMENT_GEOMETRY_BUILDERS } from './settlement'
import { STORY_DETAIL_KINDS, STORY_GEOMETRY_BUILDERS } from './story'
import { THEMED_DETAIL_KINDS, THEMED_GEOMETRY_BUILDERS } from './themed'

export const DETAIL_KINDS = [
  ...PRIMITIVE_DETAIL_KINDS,
  ...sites.landmarkKinds,
  'citadel',
  'enclave',
  'railroad',
  'goodneighbor',
  'militiaPost',

  ...STORY_DETAIL_KINDS,
  ...SETTLEMENT_DETAIL_KINDS,
  ...FALLOUT_DETAIL_KINDS,
  ...THEMED_DETAIL_KINDS,
] as const
export type DetailKind = (typeof DETAIL_KINDS)[number]

export interface DetailFootprint {
  halfWidth: number
  halfDepth: number
}

export type DetailAssetCategory =
  | 'vegetation'
  | 'earth'
  | 'building'
  | 'roadside'
  | 'story'
  | 'settlement'
  | 'wasteland'
  | 'fallout'

export interface DetailAssetDefinition {
  kind: DetailKind
  category: DetailAssetCategory
  builder: () => THREE.BufferGeometry
  footprint?: DetailFootprint
  castShadow: boolean
  roughness: number
  metalness: number
  emissive?: number
  emissiveIntensity?: number
}

type SurfaceOverride = Partial<
  Pick<
    DetailAssetDefinition,
    'castShadow' | 'roughness' | 'metalness' | 'emissive' | 'emissiveIntensity'
  >
>

function defineAsset(
  kind: DetailKind,
  category: DetailAssetCategory,
  builder: () => THREE.BufferGeometry,
  footprint?: DetailFootprint,
  override: SurfaceOverride = {}
): DetailAssetDefinition {
  return {
    kind,
    category,
    builder,
    footprint,
    castShadow: override.castShadow ?? true,
    roughness: override.roughness ?? 0.9,
    metalness: override.metalness ?? 0.02,
    emissive: override.emissive,
    emissiveIntensity: override.emissiveIntensity,
  }
}

// Reuse existing structures until the painted Blender kit loads.
function factionSite(kind: DetailKind, fallback: DetailAssetDefinition['builder']) {
  return defineAsset(kind, 'fallout', fallback, { halfWidth: 1.48, halfDepth: 1.05 })
}

const primitives = PRIMITIVE_GEOMETRY_BUILDERS
const story = STORY_GEOMETRY_BUILDERS
const settlement = SETTLEMENT_GEOMETRY_BUILDERS
const fallout = FALLOUT_GEOMETRY_BUILDERS
const themed = THEMED_GEOMETRY_BUILDERS

/**
 * Reusable procedural asset registry: geometry builder + placement footprint +
 * surface profile for every instanced detail kind in the terrain atlas.
 */
export const DETAIL_ASSETS: Record<DetailKind, DetailAssetDefinition> = {
  citadel: factionSite('citadel', primitives.bunker),
  enclave: factionSite('enclave', primitives.mast),
  railroad: factionSite('railroad', primitives.house),
  goodneighbor: factionSite('goodneighbor', story.suburbBlock),
  militiaPost: defineAsset('militiaPost', 'settlement', primitives.tower, {
    halfWidth: 0.69,
    halfDepth: 0.56,
  }),
  cypress: defineAsset('cypress', 'vegetation', primitives.cypress),
  reeds: defineAsset('reeds', 'vegetation', primitives.reeds, undefined, { castShadow: false }),
  lilies: defineAsset('lilies', 'vegetation', primitives.lilies, undefined, { castShadow: false }),
  arctic: defineAsset('arctic', 'story', sites.arctic, { halfWidth: 1.45, halfDepth: 0.94 }),
  subway: defineAsset('subway', 'story', sites.subway, { halfWidth: 1.45, halfDepth: 0.94 }),
  pier: defineAsset('pier', 'story', sites.pier, { halfWidth: 1.45, halfDepth: 0.94 }),
  highway: defineAsset('highway', 'story', sites.highway, { halfWidth: 1.45, halfDepth: 0.94 }),
  market: defineAsset('market', 'story', sites.market, { halfWidth: 1.45, halfDepth: 0.94 }),
  tree: defineAsset('tree', 'vegetation', primitives.tree),
  bush: defineAsset('bush', 'vegetation', primitives.bush, undefined, { castShadow: false }),
  rock: defineAsset('rock', 'earth', primitives.rock, undefined, {
    castShadow: false,
    roughness: 0.98,
  }),
  house: defineAsset('house', 'building', primitives.house, { halfWidth: 0.42, halfDepth: 0.38 }),
  tower: defineAsset('tower', 'building', primitives.tower, { halfWidth: 0.55, halfDepth: 0.42 }),
  bunker: defineAsset('bunker', 'building', primitives.bunker),
  shack: defineAsset('shack', 'building', primitives.shack, { halfWidth: 0.32, halfDepth: 0.28 }),
  watertower: defineAsset('watertower', 'building', primitives.watertower, {
    halfWidth: 0.37,
    halfDepth: 0.37,
  }),
  warehouse: defineAsset('warehouse', 'building', primitives.warehouse, {
    halfWidth: 0.62,
    halfDepth: 0.48,
  }),
  chimney: defineAsset('chimney', 'building', primitives.chimney, {
    halfWidth: 0.2,
    halfDepth: 0.2,
  }),
  tank: defineAsset('tank', 'building', primitives.tank, { halfWidth: 0.46, halfDepth: 0.34 }),
  mast: defineAsset('mast', 'roadside', primitives.mast, { halfWidth: 0.42, halfDepth: 0.26 }),
  ruin: defineAsset(
    'ruin',
    'wasteland',
    primitives.ruin,
    { halfWidth: 0.52, halfDepth: 0.44 },
    {
      roughness: 0.98,
    }
  ),
  wreck: defineAsset('wreck', 'wasteland', primitives.wreck, { halfWidth: 0.38, halfDepth: 0.2 }),
  vaultdoor: defineAsset('vaultdoor', 'building', primitives.vaultdoor, {
    halfWidth: 0.78,
    halfDepth: 0.67,
  }),
  vaultHatch: defineAsset(
    'vaultHatch',
    'building',
    primitives.vaultHatch,
    { halfWidth: 1.06, halfDepth: 1.0 },
    { roughness: 0.82, metalness: 0.08 }
  ),
  stash: defineAsset(
    'stash',
    'wasteland',
    primitives.stash,
    { halfWidth: 0.25, halfDepth: 0.2 },
    {
      castShadow: false,
    }
  ),
  deadTree: defineAsset('deadTree', 'vegetation', primitives.deadTree),
  fence: defineAsset('fence', 'building', primitives.fence, { halfWidth: 0.3, halfDepth: 0.08 }),
  serviceStation: defineAsset('serviceStation', 'roadside', primitives.serviceStation, {
    halfWidth: 0.62,
    halfDepth: 0.42,
  }),
  highwaySign: defineAsset('highwaySign', 'roadside', primitives.highwaySign),
  pylon: defineAsset('pylon', 'roadside', primitives.pylon, { halfWidth: 0.42, halfDepth: 0.22 }),
  checkpoint: defineAsset('checkpoint', 'roadside', primitives.checkpoint),
  diner: defineAsset(
    'diner',
    'story',
    story.diner,
    { halfWidth: 1.25, halfDepth: 0.78 },
    {
      roughness: 0.72,
      metalness: 0.12,
    }
  ),
  billboard: defineAsset(
    'billboard',
    'story',
    story.billboard,
    { halfWidth: 0.82, halfDepth: 0.16 },
    {
      roughness: 0.72,
      metalness: 0.12,
    }
  ),
  bubbleCar: defineAsset(
    'bubbleCar',
    'story',
    story.bubbleCar,
    { halfWidth: 0.64, halfDepth: 0.38 },
    {
      roughness: 0.72,
      metalness: 0.12,
    }
  ),
  suburbBlock: defineAsset('suburbBlock', 'story', story.suburbBlock, {
    halfWidth: 1.56,
    halfDepth: 1.15,
  }),
  redRocket: defineAsset(
    'redRocket',
    'story',
    story.redRocket,
    { halfWidth: 1.38, halfDepth: 1.44 },
    { roughness: 0.76, metalness: 0.08 }
  ),
  campfire: defineAsset('campfire', 'settlement', settlement.campfire, {
    halfWidth: 0.43,
    halfDepth: 0.43,
  }),
  windTurbine: defineAsset('windTurbine', 'settlement', settlement.windTurbine, {
    halfWidth: 0.81,
    halfDepth: 0.9,
  }),
  scrapWall: defineAsset('scrapWall', 'settlement', settlement.scrapWall, {
    halfWidth: 0.52,
    halfDepth: 0.2,
  }),
  brahminPen: defineAsset('brahminPen', 'settlement', settlement.brahminPen, {
    halfWidth: 0.58,
    halfDepth: 0.42,
  }),
  farmPlot: defineAsset('farmPlot', 'settlement', settlement.farmPlot, {
    halfWidth: 0.72,
    halfDepth: 0.55,
  }),
  salvageYard: defineAsset(
    'salvageYard',
    'settlement',
    settlement.salvageYard,
    {
      halfWidth: 0.84,
      halfDepth: 0.67,
    },
    { roughness: 0.78, metalness: 0.1 }
  ),
  freightDepot: defineAsset(
    'freightDepot',
    'settlement',
    settlement.freightDepot,
    {
      halfWidth: 1.0,
      halfDepth: 0.62,
    },
    { roughness: 0.78, metalness: 0.1 }
  ),
  atomShrine: defineAsset(
    'atomShrine',
    'fallout',
    fallout.atomShrine,
    { halfWidth: 1.38, halfDepth: 1.38 },
    { emissive: 0x706219, emissiveIntensity: 0.37 }
  ),
  smelterFort: defineAsset('smelterFort', 'fallout', fallout.smelterFort, {
    halfWidth: 1.5,
    halfDepth: 0.92,
  }),
  overpassFort: defineAsset('overpassFort', 'fallout', fallout.overpassFort, {
    halfWidth: 1.5,
    halfDepth: 0.92,
  }),
  ashPile: defineAsset('ashPile', 'fallout', fallout.ashPile, { halfWidth: 0.48, halfDepth: 0.4 }),
  toxicPool: defineAsset(
    'toxicPool',
    'fallout',
    fallout.toxicPool,
    {
      halfWidth: 0.62,
      halfDepth: 0.42,
    },
    {
      roughness: 0.34,
      metalness: 0.05,
      emissive: 0x27421d,
      emissiveIntensity: 0.42,
    }
  ),
  sunkenHouse: defineAsset('sunkenHouse', 'building', themed.sunkenHouse, {
    halfWidth: 0.62,
    halfDepth: 0.48,
  }),
  shipwreck: defineAsset('shipwreck', 'wasteland', themed.shipwreck, {
    halfWidth: 1.65,
    halfDepth: 0.5,
  }),
  charredPine: defineAsset('charredPine', 'vegetation', themed.charredPine),
  snowPine: defineAsset('snowPine', 'vegetation', themed.snowPine),
  mesaPillar: defineAsset('mesaPillar', 'earth', themed.mesaPillar, {
    halfWidth: 0.52,
    halfDepth: 0.52,
  }),
  glassShard: defineAsset(
    'glassShard',
    'fallout',
    themed.glassShard,
    { halfWidth: 0.46, halfDepth: 0.46 },
    { roughness: 0.2, metalness: 0.1, emissive: 0x3f7a22, emissiveIntensity: 0.55 }
  ),
  grainSilo: defineAsset('grainSilo', 'building', themed.grainSilo, {
    halfWidth: 0.86,
    halfDepth: 0.42,
  }),
}

/** Conservative rotated footprints (local x = width, local z = depth) before instance scale. */
export const DETAIL_FOOTPRINTS: Partial<Record<DetailKind, DetailFootprint>> = {}
for (const kind of DETAIL_KINDS) {
  const footprint = DETAIL_ASSETS[kind].footprint
  if (footprint) DETAIL_FOOTPRINTS[kind] = footprint
}

export const palette = {
  pier: 'Pier 7',
  highway: 'Desert highway',
  arctic: 'Research station',
  subway: 'Subway station',
  market: 'Supermarket',
  diner: 'Diner',
  serviceStation: 'Service station',
  watertower: 'Water tower',
  windTurbine: 'Wind turbine',
  campfire: 'Campfire',
  chimney: 'Chimney',
  warehouse: 'Warehouse',
  shack: 'Shack',
  mast: 'Radio mast',
  wreck: 'Wreck',
  scrapWall: 'Scrap wall',
  brahminPen: 'Brahmin pen',
  farmPlot: 'Farm plot',
} satisfies Partial<Record<DetailKind, string>>
export type Prop = {
  kind: keyof typeof palette
  x: number
  y: number
  rotation: number
  scale: number
}

export function sceneryRadius(p: { kind: DetailKind; scale: number }) {
  const f = DETAIL_FOOTPRINTS[p.kind]
  return f ? Math.hypot(f.halfWidth, f.halfDepth) * p.scale : 0.5
}
